"""Offline domain rule set and precompiled file writer. No vendor dependencies."""
from collections import defaultdict
from hashlib import sha256
import re
import struct
import zlib

from google.protobuf import descriptor_pb2 as pb, descriptor_pool, message_factory


def require(ok, msg):
    if not ok:
        raise ValueError(msg)


def schema(name, messages, comment):
    fd = pb.FileDescriptorProto(name=name+".proto", package=name, syntax="proto2")
    lines = ["// "+comment, 'syntax = "proto2";', "package "+name+";", ""]
    for typ, declaration in messages.items():
        msg = fd.message_type.add(name=typ)
        lines.append("message "+typ+" {")
        tokens = declaration.split()
        assert len(tokens)%2 == 0
        for value, field in zip(tokens[::2], tokens[1::2]):
            label = "repeated" if value.startswith("*") else "optional"
            value = value.lstrip("*")
            field_name, tag = field.split("=")
            f = msg.field.add(name=field_name, number=int(tag))
            f.label = getattr(pb.FieldDescriptorProto,"LABEL_"+label.upper())
            if value in messages:
                f.type = f.TYPE_MESSAGE
                f.type_name = "."+name+"."+value
            else:
                f.type = getattr(pb.FieldDescriptorProto,"TYPE_"+value.upper())
            lines.append(f"  {label} {value} {field_name} = {tag};")
        lines.extend(["}", ""])
    pool = descriptor_pool.DescriptorPool()
    pool.Add(fd)
    make = lambda typ: message_factory.GetMessageClass(pool.FindMessageTypeByName(name+"."+typ))
    return make, "\n".join(lines)


# Make the exchange type independent of the vendor's undocumented numbers.
make, SCHEMA = schema("domain_v1", {
    "RuleSet": """uint32 major=1 uint32 minor=2 uint32 required_features=3
        uint32 id_space=4 bytes source_sha256=5 *Rule rules=6""",
    "Rule": """string host=1 uint32 kind=2 uint32 evidence=3 uint32 port=4
        uint32 app_id=5 uint32 rule_id=6""",
}, "Offline TCP name rules. See FORMAT.md for the semantics and version gates.")
RuleSet = make("RuleSet")


OAF, IK_TRIAL, TEST = 1, 2, 3
EXACT, CHILD = 1, 2
TLS, HTTP, BOTH = 1, 2, 3
U32 = 0xffffffff
HEADER = struct.Struct("<4s15I")
ENTRY = struct.Struct("<IIHBB")
CLAUSE = struct.Struct("<IIHBB")
SLOT = struct.Struct("<II")
MAX_PROBE = 16
MAX_RULES = 1_000_000
MAX_SIZE = 64 << 20


def new_set(space, src):
    return RuleSet(major=1, minor=0, required_features=0, id_space=space,
                   source_sha256=sha256(src).digest())

def add(doc, host, kind, evidence, port, app_id, rule_id):
    doc.rules.add(host=host,kind=kind,evidence=evidence,port=port,app_id=app_id,rule_id=rule_id)


def canonical_name(s):
    # Wire names are normalized ASCII. IDNA conversion happens before this step.
    labels=s.split(".")
    return (len(s)<=253 and len(labels)>=2 and
            all(re.fullmatch(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?",x) for x in labels) and
            (re.fullmatch(r"[a-z]{2,63}",labels[-1]) or
             (labels[-1].startswith("xn--") and len(labels[-1])>4)))

def validate(doc):
    # Future metadata may be ignored. A new predicate MUST set a required bit.
    require(doc.major==1 and doc.required_features==0, "unsupported version or feature")
    require(doc.id_space in (OAF,IK_TRIAL,TEST) and len(doc.source_sha256)==32, "namespace or source")
    require(0<len(doc.rules)<=MAX_RULES, "rule count")
    seen=set()
    for r in doc.rules:
        require(r.kind in (EXACT,CHILD) and r.evidence in (TLS,HTTP,BOTH), "unknown predicate")
        require(r.HasField("port") and r.port<=65535, "missing or invalid port")
        require(r.rule_id>0 and r.app_id>0 and r.rule_id not in seen, "missing or duplicate ID")
        seen.add(r.rule_id)
        require(canonical_name(r.host), "non-canonical name")

def hash_name(name):
    h=2166136261
    for c in reversed(name):
        h=((h^c)*16777619)&U32
    return h^(h>>16)

def directory(names):
    # Static Robin Hood insertion. No insertion, eviction or heap in the reader.
    cap=1 << ((len(names)*3+1)//2-1).bit_length()
    hashes=[hash_name(name) for name in names]
    while cap <= 1<<22:
        mask=cap-1
        slots=[None]*cap
        longest=0
        for i,h in enumerate(hashes):
            d=0
            j=h&mask
            while slots[j] is not None:
                h0,i0=slots[j]
                old=(j-h0)&mask
                if old<d:
                    slots[j],(h,i)=(h,i),(h0,i0)
                    longest=max(longest,d+1)
                    d=old
                d+=1
                if d>=MAX_PROBE: break
                j=(j+1)&mask
            if d>=MAX_PROBE: break
            slots[j]=(h,i)
            longest=max(longest,d+1)
        else:
            return cap,longest,b"".join(SLOT.pack(s[0],s[1]+1) if s else bytes(8) for s in slots)
        cap*=2
    raise ValueError("excessive probe chain, keep previous index")

def compile_index(doc):
    validate(doc)
    groups=defaultdict(list)
    for r in doc.rules:
        groups[r.host.encode("ascii")].append((r.app_id,r.rule_id,r.port,r.evidence,r.kind))
    names=sorted(groups)
    cap,maxprobe,slots=directory(names)
    clauses,entries,pool=bytearray(),bytearray(),bytearray()
    suffixes=0
    for host in names:
        group=sorted(groups[host])
        require(len(group)<=32, "excessive group size")
        flags=0
        start=len(clauses)//CLAUSE.size
        for c in group:
            flags|=c[-1]
            suffixes+=c[-1]==CHILD
            clauses.extend(CLAUSE.pack(*c))
        entries.extend(ENTRY.pack(len(pool),start,len(group),len(host),flags))
        pool.extend(host)
    eo=HEADER.size
    so=eo+len(entries)
    co=so+len(slots)
    po=co+len(clauses)
    size=po+len(pool)
    require(size<=MAX_SIZE,"image too large")
    # CRC covers the entire file with word 15 treated as zero.
    blob=bytearray(HEADER.pack(b"DIDX",1,size,doc.id_space,len(names),cap,len(doc.rules),
                               suffixes,eo,so,co,po,len(pool),maxprobe,0,0))
    blob.extend(entries); blob.extend(slots); blob.extend(clauses); blob.extend(pool)
    struct.pack_into("<I",blob,60,zlib.crc32(blob))
    return bytes(blob)
