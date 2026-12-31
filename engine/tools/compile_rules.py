"""Offline compiler for user-written JSON or portable .pb input. Outputs a new revision."""
import json
import sys
from pathlib import Path
from hashlib import sha256
from google.protobuf.message import DecodeError
from domain_codec import RuleSet, TEST, EXACT, CHILD, TLS, HTTP, BOTH, new_set, add, compile_index

def unique(pairs):
    d=dict(pairs)
    if len(d)!=len(pairs):raise ValueError("duplicate JSON key")
    return d

def host(s):
    if not isinstance(s,str):raise ValueError("expect a domain name")
    if not s.isascii():
        import idna
        s=idna.encode(s,uts46=True,std3_rules=True,transitional=False).decode("ascii")
    return s.lower().removesuffix(".")

def from_json(data):
    obj=json.loads(data,object_pairs_hook=unique)
    if not isinstance(obj,dict) or set(obj)!={"version","rules"} or type(obj["version"])!=int or obj["version"]!=1:
        raise ValueError("unexpected schema")
    doc=new_set(TEST,data)
    if not isinstance(obj["rules"],list):raise ValueError("expected rule array")
    for row in obj["rules"]:
        if not isinstance(row,dict) or set(row)!={"id","app","domain","match","evidence","port"}:
            raise ValueError("unknown or missing rule field")
        if any(type(row[k])!=int for k in ("id","app","port")):raise ValueError("integer field expected")
        if row["match"] not in ("exact","subdomains") or row["evidence"] not in ("http","tls","either"):
            raise ValueError("unsupported matching mode or evidence")
        kind={"exact":EXACT,"subdomains":CHILD}[row["match"]]
        evidence={"http":HTTP,"tls":TLS,"either":BOTH}[row["evidence"]]
        add(doc,host(row["domain"]),kind,evidence,row["port"],row["app"],row["id"])
    return doc

def main():
    if len(sys.argv) not in (2,3):
        raise SystemExit("python -B compile_local.py INPUT.json|INPUT.pb [OUTPUT_DIRECTORY]")
    path=Path(sys.argv[1])
    with path.open("rb") as fp:
        data=fp.read((64<<20)+1)
    if len(data)>(64<<20):raise ValueError("input exceeds 64 MiB")
    if path.suffix==".pb":
        doc=RuleSet.FromString(data)
    elif path.suffix==".json":
        doc=from_json(data)
    else:raise ValueError("use .pb or .json input")
    image=compile_index(doc)
    pb=doc.SerializeToString(deterministic=True)
    dst=Path(sys.argv[2]) if len(sys.argv)==3 else path.parent
    dst.mkdir(parents=True,exist_ok=True)
    revision="-"+sha256(pb).hexdigest()[:16]
    stem=path.stem.removesuffix(revision)+revision
    for suffix,content in ((".pb",pb),(".didx",image)):
        out=dst/(stem+suffix)
        if not out.exists():
            with out.open("xb") as f:f.write(content)
        if out.read_bytes()!=content:raise ValueError("different output at the same revision")
        print(out.name,len(content),"bytes")
if __name__=="__main__":
    try:
        main()
    except (OSError,ValueError,TypeError,DecodeError,RecursionError) as exc:
        raise SystemExit("compile_local: "+str(exc)) from None
