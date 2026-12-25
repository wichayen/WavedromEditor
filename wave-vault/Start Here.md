ชี้เมาส์ที่ diagram แล้วกด **Edit** ที่มุมซ้ายล่างเพื่อแก้ไข หรือสั่ง *Insert timing diagram* จาก Command palette เพื่อสร้างใหม่

- [[Demo Delay Setup Hold]]: วิธีลากเส้น Delay, Setup และ Hold ทีละขั้น มีภาพเคลื่อนไหว
- [[Timing Examples]]: ตัวอย่าง delay, setup/hold, SRAM และ DDR
- [[Plain WaveDrom]]: WaveDrom ปกติที่ไม่มีข้อมูล timing

## ลองทำ

```wavedrom
{
  "signal": [
    { "name": "CLK", "wave": "p......." },
    { "name": "DATA", "wave": "x.=.=.x.", "data": ["D0", "D1"] },
    { "name": "VALID", "wave": "0.1...0." }
  ],
  "timing": { "unit": "ns", "slot": 10, "snap": 0.5 }
}
```

1. ลาก edge ของ `VALID` ที่ 20 ns ไปที่ 23 ns แล้วกด Ctrl+Z
2. กด **Delay** คลิกขอบขาขึ้นของ `CLK` ที่ 20 ns แล้วคลิก edge ของ `DATA` ที่ 20 ns
3. ช่อง Min ในตารางพร้อมพิมพ์ทันที ใส่ `2` กด Tab ใส่ `5` กด Enter จะเห็นช่วงสีเทาที่ `DATA`
4. ลาก edge ของ `DATA` นั้นไปทางขวา Min และ Max จะเพิ่มเท่ากัน แล้วกด Ctrl+Z
5. กด **Setup** คลิก edge ของ `DATA` นั้น แล้วคลิกขอบขาขึ้นของ `CLK` ที่ 30 ns ใส่ Min = `3` จะได้ margin +2
6. เปลี่ยน Min เป็น `6` จะขึ้น FAIL -1
7. กด Esc แล้วลากคลุม `DATA` 4 ช่อง กด **B** พิมพ์ `A3..A0` แล้ว Enter จะได้ค่าทีละ cycle
8. กด Ctrl+S เพื่อบันทึกโดยไม่ปิดหน้าต่าง หรือ **Save and close**

## วิธีใช้ที่ควรรู้

| ทำอะไร | วิธี |
|---|---|
| แก้ชื่อ lane หรือ label ของ bus | ดับเบิลคลิก (Tab ไปตัวถัดไป) |
| ตั้งค่าหลายช่องพร้อมกัน | ลากคลุมใน lane แล้วกด 0 1 Z X B |
| สลับ 0/1 หนึ่งช่อง | ดับเบิลคลิกช่องนั้น |
| แทรกหรือลบเวลาทุก lane | ลากบนแกนเวลา แล้วกด Insert หรือ Delete |
| เลื่อน edge พร้อมทุก edge ถัดไป | Shift+ลาก |
| ปรับ delay จากรูป | ลาก edge ปลายทางของ delay (Min และ Max เลื่อนเท่ากัน) |
| ย้าย lane | ลากชื่อ lane |
| เมนูอื่นๆ | คลิกขวา |

ช่องเวลาทุกช่องรับสูตรและหน่วย เช่น `tCO + 0.5`, `200ps`, `100MHz`

## ปุ่มลัด

| ปุ่ม | ผล |
|---|---|
| V / D / S / H | Select / Delay / Setup / Hold |
| 0 1 Z X B | ตั้งค่าที่เลือก หรือเริ่มวาดถ้ายังไม่ได้เลือก |
| ← / → | เลื่อน edge ทีละ snap (Shift = 10 เท่า) |
| Enter | แก้ชื่อหรือ label ที่เลือก |
| Ctrl+D | ทำสำเนา lane |
| Del | ลบสิ่งที่เลือก |
| Ctrl+Z / Ctrl+Y | Undo / Redo |
| Ctrl+S | บันทึกโดยไม่ปิด |
| Ctrl+ล้อเมาส์ | ซูม |
| Esc | ยกเลิกที่กำลังทำ แล้วจึงปิดหน้าต่าง |
