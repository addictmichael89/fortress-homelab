-- The ledger: what is owned, what is reserved, what is free. Counts are never overwritten.
CREATE TABLE IF NOT EXISTS owned_lots (
    lot_id      INTEGER PRIMARY KEY,
    set_num     TEXT NOT NULL,
    part_id     TEXT NOT NULL,
    ldraw_id    TEXT,
    color_id    INTEGER NOT NULL,
    is_spare    INTEGER DEFAULT 0,
    qty_total   INTEGER NOT NULL CHECK (qty_total >= 0),
    bin_label   TEXT,
    UNIQUE (set_num, part_id, color_id, is_spare)
);
CREATE INDEX IF NOT EXISTS lots_part ON owned_lots(part_id, color_id);
CREATE INDEX IF NOT EXISTS lots_ldraw ON owned_lots(ldraw_id, color_id);

CREATE TABLE IF NOT EXISTS owned_sets (
    set_num   TEXT PRIMARY KEY,
    name      TEXT NOT NULL,
    year      INTEGER,
    img_url   TEXT,
    bin_label TEXT NOT NULL,
    is_sample INTEGER NOT NULL DEFAULT 0,   -- 1 = shipped for trying things out, not on anybody's shelf
    added_at  TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS projects (
    project_id  TEXT PRIMARY KEY,
    name        TEXT NOT NULL,
    status      TEXT NOT NULL CHECK (status IN ('draft', 'built_digital', 'built_physical')),
    primary_set TEXT,
    mpd_path    TEXT,
    head_rev    TEXT,
    kit_id      INTEGER,                         -- the kit of the long list it was opened from
    created_at  TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS allocations (
    project_id  TEXT NOT NULL REFERENCES projects(project_id) ON DELETE CASCADE,
    lot_id      INTEGER NOT NULL REFERENCES owned_lots(lot_id),
    qty_used    INTEGER NOT NULL CHECK (qty_used > 0),
    role        TEXT NOT NULL,
    PRIMARY KEY (project_id, lot_id)
);

CREATE VIEW IF NOT EXISTS v_leftovers AS
SELECT
    o.lot_id, o.set_num, o.bin_label, o.part_id, o.ldraw_id, o.color_id,
    o.qty_total - COALESCE(SUM(
        CASE WHEN p.status IN ('built_physical', 'built_digital')
             THEN a.qty_used ELSE 0 END
    ), 0) AS qty_free
FROM owned_lots o
LEFT JOIN allocations a ON o.lot_id = a.lot_id
LEFT JOIN projects p    ON a.project_id = p.project_id
GROUP BY o.lot_id
HAVING qty_free > 0;

CREATE TABLE IF NOT EXISTS project_revisions (
    rev_id       TEXT PRIMARY KEY,
    project_id   TEXT NOT NULL REFERENCES projects(project_id) ON DELETE CASCADE,
    parent_rev   TEXT,
    mpd_path     TEXT NOT NULL,
    summary      TEXT NOT NULL,
    author       TEXT NOT NULL,
    physics_ok   INTEGER DEFAULT 0,
    max_stress   REAL,
    report       TEXT,                      -- the referee's full answer, JSON
    created_at   TEXT DEFAULT CURRENT_TIMESTAMP
);

-- instance_id is stable from revision to revision, so the key is the pair.
CREATE TABLE IF NOT EXISTS scene_instances (
    instance_id  TEXT NOT NULL,
    rev_id       TEXT NOT NULL REFERENCES project_revisions(rev_id) ON DELETE CASCADE,
    submodel     TEXT NOT NULL,
    role         TEXT NOT NULL,
    step_num     INTEGER NOT NULL,
    lot_id       INTEGER REFERENCES owned_lots(lot_id),   -- NULL = a part nobody owns yet (a deficit)
    part_id      TEXT NOT NULL,
    ldraw_id     TEXT NOT NULL,
    color_id     INTEGER NOT NULL,
    transform_12 TEXT NOT NULL,             -- x y z then the 3x3 row by row, LDraw frame, LDU
    stress_score REAL DEFAULT 0.0,
    status_flag  TEXT DEFAULT 'ok',
    PRIMARY KEY (rev_id, instance_id)
);

CREATE TABLE IF NOT EXISTS borrow_events (
    event_id     INTEGER PRIMARY KEY,
    project_id   TEXT NOT NULL REFERENCES projects(project_id) ON DELETE CASCADE,
    target_set   TEXT,
    source_set   TEXT NOT NULL,
    lot_id       INTEGER NOT NULL REFERENCES owned_lots(lot_id),
    qty_borrowed INTEGER NOT NULL,
    reason       TEXT,
    created_at   TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS asset_cache (
    ldraw_id     TEXT PRIMARY KEY,
    lod0_path    TEXT,
    lod1_path    TEXT,
    bbox_ldu     TEXT,
    tri_count_l1 INTEGER,
    has_logo     INTEGER DEFAULT 1,
    baked_at     TEXT DEFAULT CURRENT_TIMESTAMP
);

-- The local mirror of Rebrickable's daily files (https://rebrickable.com/downloads/).
CREATE TABLE IF NOT EXISTS cat_meta (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS cat_sets (set_num TEXT PRIMARY KEY, name TEXT, year INTEGER, theme_id INTEGER, num_parts INTEGER, img_url TEXT);
CREATE TABLE IF NOT EXISTS cat_themes (id INTEGER PRIMARY KEY, name TEXT, parent_id INTEGER);
CREATE TABLE IF NOT EXISTS cat_parts (part_id TEXT PRIMARY KEY, name TEXT, cat_id INTEGER, ldraw_id TEXT, struct_root TEXT);
CREATE INDEX IF NOT EXISTS cat_parts_root ON cat_parts(struct_root);
CREATE INDEX IF NOT EXISTS cat_parts_ld ON cat_parts(ldraw_id);
CREATE TABLE IF NOT EXISTS cat_categories (id INTEGER PRIMARY KEY, name TEXT);
CREATE TABLE IF NOT EXISTS cat_colors (id INTEGER PRIMARY KEY, name TEXT, rgb TEXT, is_trans INTEGER, ldraw_code INTEGER, bl_id INTEGER);
CREATE TABLE IF NOT EXISTS cat_color_map (color_id INTEGER, ext TEXT, ext_id INTEGER);
CREATE TABLE IF NOT EXISTS cat_inventories (id INTEGER PRIMARY KEY, version INTEGER, set_num TEXT);
CREATE INDEX IF NOT EXISTS cat_inv_set ON cat_inventories(set_num);
CREATE TABLE IF NOT EXISTS cat_inventory_parts (inventory_id INTEGER, part_id TEXT, color_id INTEGER, qty INTEGER, is_spare INTEGER, img_url TEXT);
CREATE INDEX IF NOT EXISTS cat_ip_inv ON cat_inventory_parts(inventory_id);
CREATE INDEX IF NOT EXISTS cat_ip_part ON cat_inventory_parts(part_id, color_id);
CREATE TABLE IF NOT EXISTS cat_inventory_sets (inventory_id INTEGER, set_num TEXT, qty INTEGER);
CREATE TABLE IF NOT EXISTS cat_inventory_minifigs (inventory_id INTEGER, fig_num TEXT, qty INTEGER);
CREATE INDEX IF NOT EXISTS cat_im_inv ON cat_inventory_minifigs(inventory_id);
CREATE TABLE IF NOT EXISTS cat_relationships (rel_type TEXT, child TEXT, parent TEXT);
CREATE INDEX IF NOT EXISTS cat_rel_c ON cat_relationships(child);
CREATE INDEX IF NOT EXISTS cat_rel_p ON cat_relationships(parent);
CREATE TABLE IF NOT EXISTS cat_part_map (part_id TEXT, ext TEXT, ext_id TEXT);
CREATE INDEX IF NOT EXISTS cat_pm ON cat_part_map(part_id, ext);
CREATE VIRTUAL TABLE IF NOT EXISTS fts_parts USING fts5(part_id, name, category, tokenize='porter unicode61');
CREATE VIRTUAL TABLE IF NOT EXISTS fts_sets USING fts5(set_num, name, theme, tokenize='porter unicode61');

-- How a project moves: one clip of keys per joint.
CREATE TABLE IF NOT EXISTS motion (
    project_id TEXT PRIMARY KEY REFERENCES projects(project_id) ON DELETE CASCADE,
    clip TEXT NOT NULL
);

-- What a project stands on: a grid of coloured studs with plants (backend/ground/base.py).
CREATE TABLE IF NOT EXISTS ground (
    project_id TEXT PRIMARY KEY REFERENCES projects(project_id) ON DELETE CASCADE,
    data TEXT NOT NULL
);

-- The one conversation with the master builder (backend/api/chat.py).
CREATE TABLE IF NOT EXISTS chat (id INTEGER PRIMARY KEY AUTOINCREMENT, at REAL NOT NULL, role TEXT NOT NULL, text TEXT NOT NULL, data TEXT NOT NULL DEFAULT '{}');

-- The nightly hand of new pieces (backend/ledger/bucket.py).
CREATE TABLE IF NOT EXISTS bucket_nights (night TEXT PRIMARY KEY, theme TEXT NOT NULL, kinds INTEGER NOT NULL, pieces INTEGER NOT NULL);

-- Every design the AI made, with what the checks said: the examples a LEGO adapter is trained on (backend/agents/shaper.py).
CREATE TABLE IF NOT EXISTS designs (
    id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT DEFAULT CURRENT_TIMESTAMP, wish TEXT NOT NULL, reach TEXT NOT NULL, source TEXT NOT NULL,
    ok INTEGER NOT NULL, bricks INTEGER, script TEXT, tries TEXT NOT NULL        -- tries: [{script, said, wrong | critic}]
);

-- Models from other places than the LDraw repository, one row for each kit however many places have it (backend/ledger/shelf.py).
CREATE TABLE IF NOT EXISTS kits (
    kit_id INTEGER PRIMARY KEY, set_num TEXT, title TEXT NOT NULL, theme TEXT NOT NULL, author TEXT NOT NULL DEFAULT '', source TEXT NOT NULL, link TEXT NOT NULL,
    licence TEXT NOT NULL, file TEXT NOT NULL, pieces INTEGER NOT NULL, print TEXT NOT NULL, at TEXT DEFAULT CURRENT_TIMESTAMP,     -- print: {part: how many}
    loose REAL,                                  -- the share of its bricks that touch nothing (tools/check_kits.py)
    loose_of TEXT                                -- the file that was measured
);
CREATE TABLE IF NOT EXISTS kit_missing (kit_id INTEGER PRIMARY KEY, bricks INTEGER NOT NULL, what TEXT NOT NULL);     -- bricks a kit's file has that the library has no shape for
CREATE UNIQUE INDEX IF NOT EXISTS kits_set ON kits(set_num) WHERE set_num IS NOT NULL;
CREATE TABLE IF NOT EXISTS kit_links (link TEXT PRIMARY KEY, source TEXT NOT NULL, kit_id INTEGER, said TEXT NOT NULL);     -- every file looked at, and what became of it
