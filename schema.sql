CREATE TABLE IF NOT EXISTS results (
  type  TEXT NOT NULL,      -- n5, n10, n15, vip5, vip10, vip15
  d     TEXT NOT NULL,      -- YYYY-MM-DD (เวลาไทย)
  round INTEGER NOT NULL,
  t     TEXT,               -- เวลาออกผล HH:MM
  four  TEXT NOT NULL,      -- เลข 4 ตัว (3 ตัวบน = 3 ตัวท้าย)
  two   TEXT NOT NULL,      -- 2 ตัวล่าง
  PRIMARY KEY (type, d, round)
);
CREATE TABLE IF NOT EXISTS tips (
  type    TEXT NOT NULL,
  d       TEXT NOT NULL,
  round   INTEGER NOT NULL,
  close_t TEXT,
  three   TEXT,             -- 520,831,458
  two     TEXT,             -- 58,52,50
  win     TEXT,             -- 5,2,1,8
  rood    TEXT,             -- 5,8
  PRIMARY KEY (type, d, round)
);
