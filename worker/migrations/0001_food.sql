-- База продуктов и блюд. КБЖУ хранится на единицу (unit): порция, штука, упаковка или 100 г.
CREATE TABLE IF NOT EXISTS food (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL DEFAULT 'shared',   -- shared | anika | friend
  base TEXT,                              -- id общей записи, которую эта запись переопределяет
  name TEXT NOT NULL,
  brand TEXT,                             -- сеть или магазин: Шоколадница, Глобус, Озон…
  kind TEXT NOT NULL DEFAULT 'product',   -- product | dish
  unit TEXT,                              -- «порция (240 г)», «100 г», «упаковка 250 г»
  grams REAL,
  step REAL DEFAULT 1,
  kcal REAL, p REAL, f REAL, c REAL, fi REAL,
  type TEXT,
  src TEXT,                               -- seed | manual | photo | barcode | off | web
  barcode TEXT,
  hidden INTEGER NOT NULL DEFAULT 0,
  fav INTEGER NOT NULL DEFAULT 0,
  uses INTEGER NOT NULL DEFAULT 0,
  note TEXT,
  sname TEXT NOT NULL,                    -- название+сеть в нижнем регистре, ё→е, для поиска
  updated INTEGER
);
CREATE INDEX IF NOT EXISTS food_owner ON food(owner);
CREATE INDEX IF NOT EXISTS food_brand ON food(brand);
CREATE INDEX IF NOT EXISTS food_barcode ON food(barcode);
