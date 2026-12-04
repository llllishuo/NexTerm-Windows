import re, sys, zlib
data = open(r'C:\Program Files\Gutega\VOFA+\x64\vofa+.exe', 'rb').read()
out = set()
# utf-8 runs containing CJK or ascii words
for m in re.finditer(rb'(?:[\x20-\x7e]|[\xe4-\xe9][\x80-\xbf]{2}){4,}', data):
    s = m.group().decode('utf-8', 'ignore')
    if re.search(r'[\u4e00-\u9fff]', s) or re.search(r'(wave|plot|axis|channel|cmd|command|hex|%|scale|zoom|cursor|trigger|fft|csv|frame|sample)', s, re.I):
        out.add(s)
# utf-16le runs
for m in re.finditer(rb'(?:[\x20-\x7e]\x00|[\x00-\xff][\x4e-\x9f]){4,}', data):
    s = m.group().decode('utf-16le', 'ignore')
    if re.search(r'[\u4e00-\u9fff]', s):
        out.add('[u16] ' + s)
# Qt rcc resources are zlib-compressed: find and inflate qml chunks
qml = []
for m in re.finditer(rb'\x78\x9c|\x78\xda', data):
    try:
        d = zlib.decompressobj().decompress(data[m.start():m.start() + 400000])
        if b'import Qt' in d[:400]:
            qml.append(d)
    except Exception:
        pass
print('qml chunks', len(qml))
open(r'D:\SecureCRT_Portable_topband\NexTerm\tools\_vofa_strings.txt', 'w', encoding='utf-8').write('\n'.join(sorted(out)))
with open(r'D:\SecureCRT_Portable_topband\NexTerm\tools\_vofa_qml.txt', 'w', encoding='utf-8') as f:
    for d in qml:
        f.write('\n\n=====QML=====\n' + d.decode('utf-8', 'ignore'))
print(len(out))
