/* Optional platform I/O. No file operations occur in didx_lookup(). */
#ifndef _WIN32
#define _POSIX_C_SOURCE 200809L
#endif
#include "didx_file.h"

#ifdef _WIN32
#define WIN32_LEAN_AND_MEAN
#include <windows.h>

static const void *map_ro(const char *path, size_t *size) {
    int n=MultiByteToWideChar(CP_UTF8,MB_ERR_INVALID_CHARS,path,-1,NULL,0);
    if (n<=0 || n>32768) return NULL;
    WCHAR *name=(WCHAR *)HeapAlloc(GetProcessHeap(),0,(size_t)n*sizeof(WCHAR));
    if (!name) return NULL;
    HANDLE file=INVALID_HANDLE_VALUE;
    if (MultiByteToWideChar(CP_UTF8,MB_ERR_INVALID_CHARS,path,-1,name,n)==n)
        file=CreateFileW(name,GENERIC_READ,FILE_SHARE_READ|FILE_SHARE_DELETE,
                         NULL,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,NULL);
    HeapFree(GetProcessHeap(),0,name);
    if (file==INVALID_HANDLE_VALUE) return NULL;
    LARGE_INTEGER len;
    const void *base=NULL;
    if (GetFileType(file)==FILE_TYPE_DISK && GetFileSizeEx(file,&len) &&
        len.QuadPart>=64 && len.QuadPart<=(64LL<<20)) {
        HANDLE mapping=CreateFileMappingW(file,NULL,PAGE_READONLY,0,0,NULL);
        if (mapping) {
            *size=(size_t)len.QuadPart;
            base=MapViewOfFile(mapping,FILE_MAP_READ,0,0,*size);
            CloseHandle(mapping);
        }
    }
    CloseHandle(file);
    return base;
}
static void unmap_ro(const void *base,size_t n) {
    (void)n;
    UnmapViewOfFile(base);
}
#else
#include <fcntl.h>
#include <sys/stat.h>
#include <sys/mman.h>
#include <unistd.h>

static const void *map_ro(const char *path, size_t *size) {
    int fd=open(path,O_RDONLY|O_CLOEXEC|O_NONBLOCK);
    if (fd<0) return NULL;
    struct stat st;
    void *base=MAP_FAILED;
    if (fstat(fd,&st)==0 && S_ISREG(st.st_mode) &&
        st.st_size>=64 && st.st_size<=(64L<<20)) {
        *size=(size_t)st.st_size;
        base=mmap(NULL,*size,PROT_READ,MAP_PRIVATE,fd,0);
    }
    close(fd);
    if (base==MAP_FAILED) { *size=0; return NULL; }
    return base;
}
static void unmap_ro(const void *base,size_t n) {
    munmap((void *)base,n);
}
#endif

void didx_unmap(struct didx_file *file) {
    if (file && file->base) {
        unmap_ro(file->base,file->size);
        *file=(struct didx_file){0};
    }
}

int didx_map(struct didx_file *dst,const char *path,uint32_t space) {
    if (!dst || dst->base || !path || !*path) return 0;
    struct didx_file next={0};
    next.base=map_ro(path,&next.size);
    if (!next.base) return 0;
    if (!didx_open(&next.view,next.base,next.size,space)) {
        didx_unmap(&next);
        return 0;
    }
    *dst=next;
    return 1;
}

