"""Create a non-runnable PE analysis slice with original virtual addresses.

Usage: python slice_pe.py input.exe output.exe 0xFUNCTION_START [...]
Only selected functions and minimal unwind records are copied. Use for static
IDA/LLVM analysis when opening the complete client exceeds the debugger budget.
"""
import json,struct,sys
from capstone import Cs,CS_ARCH_X86,CS_MODE_64,CS_OP_MEM
from capstone.x86_const import X86_REG_RIP
from pathlib import Path
src,out,*requested=sys.argv[1:]
b=Path(src).read_bytes()
u16=lambda at:struct.unpack_from('<H',b,at)[0]
u32=lambda at:struct.unpack_from('<I',b,at)[0]
nt=u32(0x3c);opt=nt+24;sections=opt+u16(nt+20)
base=struct.unpack_from('<Q',b,opt+24)[0]
layout=[struct.unpack_from('<8sIIIIIIHHI',b,sections+i*40) for i in range(u16(nt+6))]
def raw(rva):
 for _,vsize,va,size,offset,*_ in layout:
  if va<=rva<va+size:return offset+rva-va
 raise ValueError(f'unmapped RVA {rva:x}')
pdata,size=u32(opt+112+24),u32(opt+112+28)
records=[struct.unpack_from('<III',b,raw(pdata)+i) for i in range(0,size,12)]
functions=[]
for address in requested:
 address=int(address,0)-base
 record=next((record for record in records if record[0]<=address<record[1]),None)
 start,end=(record[0],record[1]) if record else (address,address+64)
 if (start,end) not in functions:functions.append((start,end))
functions.sort()
def merge(ranges,gap=0):
 groups=[]
 for lo,hi in sorted(ranges):
  if groups and lo<=groups[-1][1]+gap:groups[-1]=(groups[-1][0],max(groups[-1][1],hi))
  else:groups.append((lo,hi))
 return groups
code_groups=merge([(start//4096*4096,(end+4095)//4096*4096) for start,end in functions])
dis=Cs(CS_ARCH_X86,CS_MODE_64);dis.detail=True
pages=[]
for start,end in functions:
 for insn in dis.disasm(b[raw(start):raw(end-1)+1],base+start):
  for operand in insn.operands:
   if operand.type==CS_OP_MEM and operand.mem.base==X86_REG_RIP:
    rva=insn.address+insn.size+operand.mem.disp-base
    for _,vs,va,size,offset,*rest in layout:
     if va<=rva<va+size and not rest[-1]&0xA0000000:
      lo=rva//4096*4096;hi=min((rva//4096+2)*4096,va+size)
      pages.append((lo,hi))
data_groups=merge(pages,65536)
while len(code_groups)+len(data_groups)>85:
 gap=min(data_groups[i+1][0]-data_groups[i][1] for i in range(len(data_groups)-1))
 data_groups=merge(data_groups,gap)
groups=sorted([(a,z,True) for a,z in code_groups]+[(a,z,False) for a,z in data_groups])
count=len(groups)+1
headers=(sections+count*40+511)//512*512
image=bytearray(headers);image[:sections]=b[:sections]
struct.pack_into('<H',image,nt+6,count)
struct.pack_into('<I',image,opt+16,functions[0][0])
struct.pack_into('<I',image,opt+60,headers)
image[opt+112:opt+112+16*8]=bytes(16*8)
nextRaw=headers
for i,(start,end,is_code) in enumerate(groups):
 code=b[raw(start):raw(end-1)+1]
 struct.pack_into('<8sIIIIIIHHI',image,sections+i*40,('.code'+str(i)).encode(),len(code),start,len(code),nextRaw,0,0,0,0,0x60000020 if is_code else 0x40000040)
 image.extend(code);nextRaw+=len(code)
unwindRVA=(groups[-1][1]+4095)//4096*4096
meta=bytearray()
for start,end in functions:meta+=struct.pack('<III',start,end,unwindRVA+len(functions)*12)
meta+=bytes([1,0,0,0]);meta.extend(bytes((-len(meta))%512))
struct.pack_into('<8sIIIIIIHHI',image,sections+len(groups)*40,b'.pdata',len(meta),unwindRVA,len(meta),nextRaw,0,0,0,0,0x40000040)
struct.pack_into('<II',image,opt+112+24,unwindRVA,len(functions)*12)
struct.pack_into('<I',image,opt+56,unwindRVA+4096)
image.extend(meta)
Path(out).write_bytes(image)
Path(out+'.json').write_text(json.dumps({'analysisOnly':True,'source':src,'imageBase':hex(base),'functions':[{'start':hex(base+a),'end':hex(base+z)} for a,z in functions]},indent=2),encoding='utf-8')
print(f'Created analysis-only slice: {len(image)} bytes, {len(functions)} functions')
