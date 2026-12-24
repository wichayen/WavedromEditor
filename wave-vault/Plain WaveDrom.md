block ที่ไม่มี `timing` วาดด้วย WaveDrom โดยตรง กด **Edit** ได้เช่นกัน ข้อมูล timing จะถูกเพิ่มเมื่อเริ่มใช้เท่านั้น

```wavedrom
{ signal: [
  { name: 'clk', wave: 'p.....|...' },
  { name: 'dat', wave: 'x.345x|=.x', data: ['head', 'body', 'tail', 'data'] },
  { name: 'req', wave: '0.1..0|1.0' },
  {},
  { name: 'ack', wave: '1.....|01.' }
]}
```

## Group และลูกศร

```wavedrom
{ signal: [
  ['Host',
    { name: 'req', wave: '0.1...0.', node: '..a...c' },
    { name: 'addr', wave: 'x.3...x.', data: ['A1'] }],
  ['Dev',
    { name: 'ack', wave: '0...1.0.', node: '....b' }]
], edge: ['a~>b wait', 'b~>c done'] }
```

## Register (แก้ในช่อง code พร้อมดูภาพตัวอย่าง)

```wavedrom
{ reg: [
  { bits: 7, name: 'opcode' }, { bits: 5, name: 'rd' }, { bits: 3, name: 'func3' },
  { bits: 5, name: 'rs1' }, { bits: 12, name: 'imm[11:0]' }
]}
```
