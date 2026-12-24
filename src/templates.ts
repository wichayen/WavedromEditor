/** Starting points for a new diagram. */
export const TEMPLATES: Record<string, string> = {
  "Clock and data": `{
  "signal": [
    { "name": "CLK", "wave": "p...", "node": ".AD" },
    { "name": "Q", "wave": "=3..", "data": ["Q0", "Q1"], "node": ".B" },
    { "name": "D", "wave": "=4..", "data": ["D0", "D1"], "node": ".C" }
  ],
  "timing": {
    "unit": "ns", "slot": 10, "snap": 0.5,
    "relations": [
      { "type": "delay", "name": "tCO", "from": "A", "to": "B", "min": 1, "max": 3 },
      { "type": "delay", "name": "tPD", "from": "B", "to": "C", "min": 2, "max": 4 },
      { "type": "setup", "name": "tSU", "from": "C", "to": "D", "min": 1.5 }
    ]
  }
}`,
  Handshake: `{
  "signal": [
    { "name": "CLK", "wave": "p......." },
    { "name": "VALID", "wave": "01....0." },
    { "name": "READY", "wave": "0.10.10." },
    { "name": "DATA", "wave": "x3.4..x.", "data": ["D0", "D1"] }
  ],
  "timing": { "unit": "ns", "slot": 10, "snap": 0.5 }
}`,
  SPI: `{
  "signal": [
    { "name": "CS_N", "wave": "10........1" },
    { "name": "SCLK", "wave": "0.p.......0" },
    { "name": "MOSI", "wave": "x=========x", "data": ["", "D7", "D6", "D5", "D4", "D3", "D2", "D1", "D0"] },
    { "name": "MISO", "wave": "z=========z", "data": ["", "Q7", "Q6", "Q5", "Q4", "Q3", "Q2", "Q1", "Q0"] }
  ],
  "timing": { "unit": "ns", "slot": 100, "snap": 5 }
}`,
  Blank: `{
  "signal": [
    { "name": "CLK", "wave": "p......." }
  ],
  "timing": { "unit": "ns", "slot": 10, "snap": 0.5 }
}`,
};
export const TEMPLATE = TEMPLATES["Clock and data"];
