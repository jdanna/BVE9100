#!/usr/bin/env python3
"""Build the switcher and mixer "dialogue" libraries for the emulator's own devices: SWDLG2.OBJ and MXDLG2.OBJ.

A BVE-9100 gets its SWMEM and MXMEM menus from such a library. The system disks carry empty ones; Sony sold a disk per
switcher or mixer family (BZE-9604, 9605, 9611 ...) whose installer overwrites them. The mixer disk survives
(ref/SS01CS_1.ZIP), the switcher ones do not, and neither would fit the virtual devices. So these are written from
scratch to the same interface (docs/rs422-idc.md, "Dialogue libraries"):

  switcher  one bank, M/E 1, with its key, as Sony's BVS-3000 menu has ME1 with AUTO TRAN, DSK MIX and FADE BLK: CUT and
            MIX take the preset bus, KEY CUT and KEY MIX turn the key on or off, FADE BLK fades the picture to or from
            black; SOURCE # puts a crosspoint on the preset bus. The key's fill is AX1
  mixer     CH-1 to CH-4 and ALL CH: fade to the preset bus at a rate (0 = cut), and SOURCE # for the preset bus

usage: mkdlg.py OUTDIR
"""
import os, struct, sys

# ---- a very small 68000 assembler: code is a list of words (bytes), labels (str) and fixups (tuples)
class Code:
    def __init__(self, base): self.base, self.b, self.labels, self.fix = base, bytearray(), {}, []
    def w(self, *words):
        for x in words: self.b += struct.pack('>H', x & 0xFFFF)
    def label(self, n): self.labels[n] = len(self.b)
    def br(self, op, to): self.w(op); self.fix.append((len(self.b), to, 'rel')); self.w(0)        # bcc.w / bsr.w
    def abs32(self, op, to):                                                                        # op <label or address>.l
        self.w(op)
        if isinstance(to, str): self.fix.append((len(self.b), to, 'abs')); self.w(0, 0)
        else: self.w(to >> 16, to)
    def done(self, ext):
        for at, to, kind in self.fix:
            if kind == 'rel': struct.pack_into('>h', self.b, at, self.labels[to] - at)
            else: struct.pack_into('>I', self.b, at, ext[to])
        return bytes(self.b)
BRA, BSR, BNE, BEQ, BHI, BCC = 0x6000, 0x6100, 0x6600, 0x6700, 0x6200, 0x6400
LEA_A1 = 0x43F9                                   # lea xxx.l,a1
RTS = 0x4E75

TRANS, SOURCE = 1, 2                              # payload byte 1: what the event does
# the switcher's effects, payload byte 3 of a TRANS event: (F key label, name in the TRANSITION prompt, text in the event line)
EFFECTS = [('CUT', 'CUT', '-CUT'), ('MIX', 'MIX', '-MIX'), ('KEY CUT', 'KCUT', '-KEY CUT'), ('KEY MIX', 'KMIX', '-KEY MIX'), ('FADE BLK', 'FADE', '-FADE BLK')]
BLANK9 = ' ' * 9
RATES = 0x90012062                                # MDISP's transition rate per effect key, F1 first, 4 bytes each

def module(name, kind, tbase, dbase, text_code, desc, strings, words):
    """Assemble header + pointers + code and descriptor + string table + strings into a .abs image."""
    data = bytearray(b'\0' * 4) + desc            # the descriptor sits at +4, as in Sony's stub
    ext = {'desc': dbase + 4}
    pool = {}
    def put(s):
        if s not in pool: pool[s] = dbase + len(data); data.extend(s.encode() + b'\0')
        return pool[s]
    for k, s in words.items(): ext[k] = put(s)
    ptrs = [put(s) if s is not None else 0 for s in strings]
    while len(data) % 4: data.append(0)
    ext['strings'] = dbase + len(data)
    for p in ptrs: data += struct.pack('>I', p)
    while len(data) % 4: data.append(0)
    c = Code(tbase)
    c.b += struct.pack('>IIIH', 0, 0, 0, 0) + (f'V1.00 261215{name}').ljust(20)[:20].encode() + b'\0\0'
    c.b += b'\0\0' + ('BVE9100 EMULATOR ' + kind).ljust(30)[:30].encode()
    c.b = c.b.ljust(0x4E, b'\0')
    c.b = c.b.ljust(0x150, b'\0')                 # 0x4E-0x14F: pointers, 0 = not there
    text_code(c)
    body = bytearray(c.done(ext))
    struct.pack_into('>II', body, 0x4E, ext['desc'], ext['strings'])
    for off, lab in {0x56: 'one', 0x5A: 'show', 0x5E: 'one', 0x62: 'one', 0x66: 'room', 0x6A: 'one', 0x6E: 'recall',
                     0x7A: 'trans', 0x8A: 'opened'}.items():
        if lab in c.labels: struct.pack_into('>I', body, off, tbase + c.labels[lab])
    while len(body) % 4: body.append(0)
    return struct.pack('>HHIIIIII', 0x992D, 0, len(body), len(data), 0, 0, tbase, dbase) + bytes(body) + bytes(data)

def common(c):
    c.label('one'); c.w(0x7E01, RTS)                                    # moveq #1,d7
    # room(lib, long out[4], ...): how far the event can be trimmed back and forward: -1 = no limit
    c.label('room'); c.w(0x206F, 8, 0x70FF, 0x20C0, 0x20C0, 0x20C0, 0x2080, 0x7E03, RTS)
    # cat: append the string at a1 to a0
    c.label('cat'); c.w(0x10D9); c.br(BNE, 'cat'); c.w(0x5388, RTS)      # move.b (a1)+,(a0)+ ; bne ; subq.l #1,a0
    # num: append d0.b in decimal, 0-99
    c.label('num'); c.w(0x0280, 0, 0xFF, 0x80FC, 10, 0x4A00); c.br(BEQ, 'num1')   # andi.l ; divu #10,d0 ; tst.b d0
    c.w(0x0600, 0x30, 0x10C0); c.label('num1')                          # addi.b #'0',d0 ; move.b d0,(a0)+
    c.w(0x4840, 0x0600, 0x30, 0x10C0, RTS)                              # swap d0 ...
    # src: append "-SRC " and the number in payload byte 3 (FF = none yet)
    c.label('src'); c.abs32(LEA_A1, 'w_src'); c.br(BSR, 'cat')
    c.w(0x102A, 3, 0x0C00, 0xFF); c.br(BEQ, 'src1'); c.br(BSR, 'num'); c.label('src1'); c.w(RTS)
    c.label('end'); c.w(0x4218, 0x2E08, 0x9EAF, 8, RTS)                  # clr.b (a0)+ ; d7 = length with the 0
    # recall(rec, out): a number was entered: [3, SOURCE, bank, number]
    c.label('recall'); c.w(0x226F, 4, 0x206F, 8, 0x10FC, 3, 0x10FC, SOURCE, 0x10E9, 2, 0x10A9, 3, 0x7E04, RTS)

def switcher_code(c):
    common(c)
    # trans(lib, rec, out, df): [3, TRANS, bank, 0 cut / 1 fade]; the editor adds the rate
    c.label('trans'); c.w(0x226F, 8, 0x206F, 12, 0x10FC, 3, 0x10FC, TRANS, 0x10E9, 2, 0x10A9, 5, 0x7E04, RTS)
    # show(payload, text): "ME1-KEY CUT", "ME1-SRC 3". An event stored with the old KEY bank (1) shows as the key's
    c.label('show'); c.w(0x246F, 4, 0x206F, 8); c.abs32(LEA_A1, 'w_me'); c.br(BSR, 'cat')
    c.w(0x0C2A, TRANS, 1); c.br(BNE, 's3')
    c.w(0x102A, 3, 0x4A2A, 2); c.br(BEQ, 's1'); c.w(0x5400); c.label('s1')     # d0 = effect; addq.b #2,d0 for bank 1
    c.abs32(LEA_A1, 'w_e0')
    for i in range(1, len(EFFECTS)):
        c.w(0x0C00, i); c.br(BNE, f'n{i}'); c.abs32(LEA_A1, f'w_e{i}'); c.label(f'n{i}')
    c.br(BSR, 'cat'); c.br(BRA, 'end')
    c.label('s3'); c.br(BSR, 'src'); c.br(BRA, 'end')
    # opened(desc, strings, rec): SET EFF has picked a bank: the cuts' rates are always 0 (MAIN's rate per function key)
    c.label('opened')
    for i, (key, _, _) in enumerate(EFFECTS):
        if key.endswith('CUT'): c.abs32(0x42B9, RATES + 4 * i)
    c.w(RTS)

def mixer_code(c):
    common(c)
    # trans: [3, TRANS, 0, channels (bit 0 = CH-1)]; rec+5 below 8 means all of them
    c.label('trans'); c.w(0x226F, 8, 0x206F, 12, 0x10FC, 3, 0x10FC, TRANS, 0x4218, 0x1029, 5, 0x0C00, 8); c.br(BCC, 't1')
    c.w(0x700F); c.label('t1'); c.w(0x0200, 15, 0x1080, 0x7E04, RTS)     # moveq #15,d0 ; andi.b #15,d0 ; move.b d0,(a0)
    # show: "AUD-CH 12", "AUD-ALL CH", "AUD-SRC 3"
    c.label('show'); c.w(0x246F, 4, 0x206F, 8); c.abs32(LEA_A1, 'w_aud'); c.br(BSR, 'cat')
    c.w(0x0C2A, TRANS, 1); c.br(BNE, 's3')
    c.abs32(LEA_A1, 'w_all'); c.w(0x0C2A, 15, 3); c.br(BNE, 's1'); c.br(BSR, 'cat'); c.br(BRA, 'end')
    c.label('s1'); c.abs32(LEA_A1, 'w_ch'); c.br(BSR, 'cat'); c.w(0x122A, 3, 0x7031)   # d1 = channels, d0 = '1'
    c.label('s2'); c.w(0xE209); c.br(BCC, 's4'); c.w(0x10C0); c.label('s4')            # lsr.b #1,d1 ; move.b d0,(a0)+
    c.w(0x5200, 0x0C00, 0x35); c.br(BNE, 's2'); c.br(BRA, 'end')                       # addq.b ; cmpi.b #'5',d0
    c.label('s3'); c.br(BSR, 'src'); c.br(BRA, 'end')

def table(entries, size):
    blanks = [(0, 8, '   '), (8, 16, BLANK9), (16, 24, ''), (24, 32, BLANK9), (32, 34, ' ' * 34), (34, 42, BLANK9),
              (42, 50, '  '), (50, 58, ''), (58, 66, BLANK9), (66, size, '')]
    t = [next(s for a, b, s in blanks if a <= i < b) for i in range(size)]
    for i, s in entries.items(): t[i] = s
    return t

def descriptor(**at):
    d = bytearray(0x46)
    d[0x16] = 0; d[0x17] = 0x7F
    for k, v in at.items(): o = int(k[1:], 16); d[o:o + len(v)] = bytes(v)
    return bytes(d)

def build():
    sw = module('SWDLG', 'SWITCHER', 0xC4000000, 0xD4000000, switcher_code,
        # +00 features; +08 / +0A bank 0 (M/E 1, bus bit 0); +0E function keys; +12 sources 1-10; +22 effect keys F1-F5
        descriptor(x00=[0x9F, 0xFB, 0xFD, 0x00], x08=[0, 1], x0A=[0, 1], x0E=[0, 0xF8], x12=[1, 10, 0, 0],
                   x22=[0, (1 << len(EFFECTS)) - 1]),
        table({0: 'ME1', 8: '  M/E 1  ', 42: 'M1', 66: 'SOURCE #', 32: 'ACTIVE BANK (B1:M/E 1)'.ljust(34),
               **{50 + i: s for i, (_, s, _) in enumerate(EFFECTS)}, **{58 + i: k.center(9) for i, (k, _, _) in enumerate(EFFECTS)}}, 92),
        {'w_me': 'ME1', 'w_src': '-SRC ', **{f'w_e{i}': t for i, (_, _, t) in enumerate(EFFECTS)}})
    mx = module('MXDLG', 'MIXER', 0xC2000000, 0xD2000000, mixer_code,
        descriptor(x00=[0x9F, 0xFB, 0xFF, 0x10], x08=[0, 1], x0A=[0, 1], x0E=[0, 0xF8], x12=[1, 10, 0, 0],
                   x22=[0, 0x8F], x26=[0, 0x0F], x28=[0, 0x80]),
        table({0: 'AUD', 8: '   AUD   ', 32: 'ACTIVE BANK (B1:AUD)'.ljust(34), 50: 'CH1', 51: 'CH2', 52: 'CH3', 53: 'CH4',
               57: 'ALL', 58: '  CH-1   ', 59: '  CH-2   ', 60: '  CH-3   ', 61: '  CH-4   ', 65: ' ALL CH  '}, 92),
        {'w_aud': 'AUD', 'w_all': '-ALL CH', 'w_ch': '-CH ', 'w_src': '-SRC '})
    return {'SWDLG2.OBJ': sw, 'MXDLG2.OBJ': mx}

if __name__ == '__main__':
    if len(sys.argv) != 2: sys.exit(__doc__)
    for name, image in build().items():
        with open(os.path.join(sys.argv[1], name), 'wb') as f: f.write(image)
        print(f'{name}: {len(image)} bytes')
