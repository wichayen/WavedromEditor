ป้ายของ setup/hold อ่านว่า `ชื่อ ค่าที่ต้องการ ผล margin` เช่น `tSU 1.5 ✓ +1.5` คือผ่านและเหลือ 1.5 ns ส่วน `✗` สีแดงคือไม่ผ่าน ตัวเลขทั้งหมดเป็นค่าสมมติ

## Register to register

`tCO` ทำให้ `Q` เปลี่ยน แล้ว `tPD` ทำให้ `D` เปลี่ยนตาม

```wavedrom
{
  "signal": [
    { "name": "CLK", "wave": "P...", "node": ".AB" },
    { "name": "Q", "wave": "==..", "data": ["Q0", "Q1"], "node": ".C" },
    { "name": "D", "wave": "==..", "data": ["D0", "D1"], "node": ".E" }
  ],
  "config": { "hscale": 3 },
  "timing": {
    "unit": "ns", "slot": 10, "snap": 0.5,
    "relations": [
      { "type": "delay", "name": "tCO", "from": "A", "to": "C", "min": 1, "max": 3 },
      { "type": "delay", "name": "tPD", "from": "C", "to": "E", "min": 2, "max": 4 },
      { "type": "setup", "name": "tSU", "from": "E", "to": "B", "min": 1.5 },
      { "type": "hold", "name": "tH", "from": "A", "to": "E", "min": 0.5 }
    ]
  }
}
```

## Setup ไม่ผ่าน

วงจรเดิม แต่ `tPD` สูงสุดเพิ่มเป็น 8 ns ลองแก้ด้วยการเพิ่ม *Time per cell* (กด Esc ให้ไม่มีอะไรถูกเลือก แล้วดูแผง Diagram ด้านขวา) ซึ่งเท่ากับลดความถี่ clock

```wavedrom
{
  "signal": [
    { "name": "CLK", "wave": "P...", "node": ".AB" },
    { "name": "Q", "wave": "==..", "data": ["Q0", "Q1"], "node": ".C" },
    { "name": "D", "wave": "==..", "data": ["D0", "D1"], "node": ".E" }
  ],
  "config": { "hscale": 3 },
  "timing": {
    "unit": "ns", "slot": 10, "snap": 0.5,
    "relations": [
      { "type": "delay", "name": "tCO", "from": "A", "to": "C", "min": 1, "max": 3 },
      { "type": "delay", "name": "tPD", "from": "C", "to": "E", "min": 2, "max": 8 },
      { "type": "setup", "name": "tSU", "from": "E", "to": "B", "min": 1.5 }
    ]
  }
}
```

## Asynchronous SRAM read

`DATA` รอทั้ง `tAA` และ `tOE` ตัวที่มาช้าที่สุดเป็นตัวกำหนด

```wavedrom
{
  "signal": [
    { "name": "ADDR", "wave": "x=.......x", "data": ["A0"], "node": ".A" },
    { "name": "OE#", "wave": "1..0....1.", "node": "...B....C" },
    { "name": "DATA", "wave": "z..=....z.", "data": ["Q(A0)"], "node": "...D....E" }
  ],
  "config": { "hscale": 2 },
  "timing": {
    "unit": "ns", "slot": 10, "snap": 1,
    "relations": [
      { "type": "delay", "name": "tAA", "from": "A", "to": "D", "min": 20, "max": 45 },
      { "type": "delay", "name": "tOE", "from": "B", "to": "D", "min": 5, "max": 15 },
      { "type": "delay", "name": "tOHZ", "from": "C", "to": "E", "min": 2, "max": 8 }
    ]
  }
}
```

## DDR: ตรวจทั้งสองขอบของ clock

```wavedrom
{
  "signal": [
    { "name": "CLK", "wave": "p...", "period": 2, "node": ".A", "timing": { "half": ".B" } },
    { "name": "DQ", "wave": "========.", "phase": 0.5, "data": ["D0", "D1", "D2", "D3", "D4", "D5", "D6", "D7"], "node": "..C.D" }
  ],
  "config": { "hscale": 2 },
  "timing": {
    "unit": "ns", "slot": 5, "snap": 0.1,
    "relations": [
      { "type": "setup", "name": "tDS", "from": "C", "to": "A", "min": 1 },
      { "type": "hold", "name": "tDH", "from": "B", "to": "D", "min": 1 }
    ]
  }
}
```

## ใช้ค่าจาก datasheet ซ้ำด้วยตัวแปร

`tCO` และ `tPCB` ใส่ครั้งเดียวในตาราง แล้วใช้ในสูตรของ `D0` และ `D1` ลองเปลี่ยน max ของ `tCO` เป็น 5

```wavedrom
{
  "signal": [
    { "name": "CLK", "wave": "P...", "node": ".AB" },
    { "name": "D0", "wave": "=3..", "data": ["", "a"], "node": ".C" },
    { "name": "D1", "wave": "=4..", "data": ["", "b"], "node": ".D" }
  ],
  "config": { "hscale": 3 },
  "timing": {
    "unit": "ns", "slot": 10, "snap": 0.5,
    "vars": [
      { "name": "tCO", "min": 1, "max": 4 },
      { "name": "tPCB", "min": "300ps", "max": "500ps" }
    ],
    "relations": [
      { "type": "delay", "name": "tD0", "from": "A", "to": "C", "min": "tCO + tPCB", "max": "tCO + tPCB" },
      { "type": "delay", "name": "tD1", "from": "A", "to": "D", "min": "tCO + 2*tPCB", "max": "tCO + 2*tPCB" },
      { "type": "setup", "name": "tSU0", "from": "C", "to": "B", "min": 2 },
      { "type": "setup", "name": "tSU1", "from": "D", "to": "B", "min": 2 }
    ]
  }
}
```
