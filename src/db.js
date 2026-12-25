// The tables and the starting records. Works with any database that has prepare, exec and tx.
import { hashPassword, newToken } from './auth.js';
import { CENTRES, roughKm } from './geo.js';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS admins (username TEXT PRIMARY KEY, pass_hash TEXT NOT NULL, is_default INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS donors (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, address TEXT NOT NULL, pincode TEXT NOT NULL, map_link TEXT,
  status TEXT NOT NULL DEFAULT 'Requested', contact_name TEXT, phone TEXT,
  pass_hash TEXT, setup_code_hash TEXT, setup_code_expires INTEGER, created_at INTEGER);
CREATE TABLE IF NOT EXISTS hunger_spots (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, address TEXT NOT NULL, pincode TEXT NOT NULL, map_link TEXT,
  people INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'Requested', contact_name TEXT, phone TEXT, record_date TEXT);
CREATE TABLE IF NOT EXISTS vehicles (
  id INTEGER PRIMARY KEY AUTOINCREMENT, vehicle_number TEXT NOT NULL UNIQUE, driver TEXT NOT NULL, phone TEXT,
  available INTEGER NOT NULL DEFAULT 1, last_pincode TEXT, pass_hash TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS distances (a TEXT, b TEXT, km REAL NOT NULL, source TEXT, PRIMARY KEY (a, b));
CREATE TABLE IF NOT EXISTS opportunities (
  n INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE,
  donor_id TEXT NOT NULL, donor_name TEXT, donor_pincode TEXT, pickup_location TEXT, pickup_map TEXT,
  hungerspot_id TEXT, second_spot_id TEXT, spot_name TEXT, spot_pincode TEXT, spot_people INTEGER,
  status TEXT NOT NULL DEFAULT 'Requested' CHECK (status IN ('Requested','In-Progress','Delivered','Closed')),
  vehicle_id INTEGER, driver_name TEXT, creator_id TEXT, creator_type TEXT,
  estimated_count TEXT, actual_count TEXT, feeding_count INTEGER, food_collected INTEGER DEFAULT 0,
  food_ready_by INTEGER, safe_until INTEGER, pickup_eta INTEGER, ack_due INTEGER, acked_at INTEGER,
  pickedup_at INTEGER, delivered_at INTEGER, delivered_by TEXT, closed_at INTEGER,
  checklist TEXT, notes TEXT DEFAULT '', blocked INTEGER DEFAULT 0,
  proof_status TEXT, closure_reason TEXT, duplicate_of TEXT,
  people_fed_estimated INTEGER, people_fed_confirmed INTEGER, created_at INTEGER, last_updated_at INTEGER);
CREATE TABLE IF NOT EXISTS photos (
  id TEXT PRIMARY KEY, opportunity_id TEXT, stage TEXT, mime TEXT, data BLOB, uploaded_by TEXT, created_at INTEGER);
CREATE TABLE IF NOT EXISTS approvals (
  id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT, opportunity_id TEXT, subject TEXT, title TEXT, knows TEXT, unknown TEXT,
  options TEXT, status TEXT DEFAULT 'open', decision TEXT, note TEXT, created_at INTEGER, decided_at INTEGER);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT, role TEXT, user_id TEXT, sender TEXT, text TEXT,
  opportunity_id TEXT, photos TEXT, actions TEXT, created_at INTEGER);
CREATE TABLE IF NOT EXISTS drafts (donor_id TEXT PRIMARY KEY, data TEXT, asked_at INTEGER, escalated INTEGER DEFAULT 0, duplicate_of TEXT);
CREATE TABLE IF NOT EXISTS counts (opportunity_id TEXT PRIMARY KEY, vehicle_id INTEGER, items TEXT NOT NULL, confirmed INTEGER DEFAULT 0, updated_at INTEGER);
CREATE TABLE IF NOT EXISTS usage (
  id INTEGER PRIMARY KEY AUTOINCREMENT, persona TEXT, user_id TEXT, opportunity_id TEXT, pending INTEGER DEFAULT 0,
  mode TEXT, model TEXT, input_tokens INTEGER, output_tokens INTEGER, cost_usd REAL, created_at INTEGER);
CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, role TEXT, user_id TEXT, expires_at INTEGER);
CREATE TABLE IF NOT EXISTS tries (k TEXT PRIMARY KEY, n INTEGER, until INTEGER);
CREATE TABLE IF NOT EXISTS audit (id INTEGER PRIMARY KEY AUTOINCREMENT, who TEXT, action TEXT, detail TEXT, created_at INTEGER);
CREATE TABLE IF NOT EXISTS logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, level TEXT, source TEXT, who TEXT, action TEXT, message TEXT, detail TEXT,
  n INTEGER DEFAULT 1, checked INTEGER DEFAULT 0, first_at INTEGER, last_at INTEGER);
CREATE TABLE IF NOT EXISTS issues (
  id INTEGER PRIMARY KEY AUTOINCREMENT, role TEXT, user_id TEXT, who TEXT, opportunity_id TEXT, text TEXT,
  status TEXT, note TEXT, created_at INTEGER, resolved_at INTEGER);
CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT);
CREATE INDEX IF NOT EXISTS usage_by_opp ON usage (opportunity_id);
CREATE INDEX IF NOT EXISTS photos_by_opp ON photos (opportunity_id);
CREATE INDEX IF NOT EXISTS approvals_by_opp ON approvals (opportunity_id);
CREATE INDEX IF NOT EXISTS messages_by_user ON messages (role, user_id);
CREATE INDEX IF NOT EXISTS opps_by_donor ON opportunities (donor_id);
CREATE INDEX IF NOT EXISTS opps_by_vehicle ON opportunities (vehicle_id);
INSERT OR IGNORE INTO meta VALUES ('version', '1');
`;

export function initDb(db, { records, adminPassword }) {
  db.exec(SCHEMA);
  db.tx(() => {
    if (!db.prepare('SELECT 1 FROM admins').get()) seed(db, records, adminPassword);
    // Drivers choose their own password with a setup code. Earlier number plate passwords and PINs stop working:
    // an empty hash never matches. The columns are added here so that new and existing databases take the same path.
    if (!db.prepare("SELECT 1 FROM meta WHERE k='driver_codes'").get()) {
      db.exec('ALTER TABLE vehicles ADD COLUMN setup_code_hash TEXT');
      db.exec('ALTER TABLE vehicles ADD COLUMN setup_code_expires INTEGER');
      db.prepare("UPDATE vehicles SET pass_hash=''").run();
      db.prepare("DELETE FROM sessions WHERE role='driver'").run();
      db.prepare("INSERT INTO meta VALUES ('driver_codes','1')").run();
    }
    // Placeholder numbers, once, for vehicles without a phone: 980000 and the last 4 digits of the vehicle number.
    if (!db.prepare("SELECT 1 FROM meta WHERE k='dummy_phones'").get()) {
      db.prepare("UPDATE vehicles SET phone='980000' || substr(vehicle_number, -4) WHERE phone IS NULL OR phone=''").run();
      db.prepare("UPDATE meta SET v=v+1 WHERE k='version'").run();
      db.prepare("INSERT INTO meta VALUES ('dummy_phones','1')").run();
    }
    // Who added each record: the agent, by chat, or the admin, with a form. Earlier chat entries are found by the agent's own message.
    if (!db.prepare("SELECT 1 FROM meta WHERE k='created_by'").get()) {
      for (const t of ['donors', 'hunger_spots', 'vehicles']) db.exec(`ALTER TABLE ${t} ADD COLUMN created_by TEXT NOT NULL DEFAULT 'admin' CHECK (created_by IN ('agent','admin'))`);
      for (const t of ['donors', 'hunger_spots']) db.prepare(`UPDATE ${t} SET created_by='agent' WHERE EXISTS (SELECT 1 FROM messages m WHERE m.role='admin' AND m.sender='agent' AND m.text LIKE 'I''ve created % as ' || ${t}.id || '. It %')`).run();
      db.prepare("UPDATE meta SET v=v+1 WHERE k='version'").run();
      db.prepare("INSERT INTO meta VALUES ('created_by','1')").run();
    }
    // Made-up names, once, for the drivers still called "Sample Driver 1" and so on. Any other name is kept.
    if (!db.prepare("SELECT 1 FROM meta WHERE k='driver_names'").get()) {
      const NAMES = ['Kavitha Rao', 'Prakash Naidu', 'Joseph Mathew', 'Lakshmi Devi', 'Harish Verma', 'Meena Joshi', 'Arjun Patil', 'Sanjay Kulkarni'];
      for (const v of db.prepare("SELECT id,driver FROM vehicles WHERE driver GLOB 'Sample Driver [0-9]*'").all()) {
        const name = NAMES[(parseInt(v.driver.slice(14), 10) - 1 + NAMES.length) % NAMES.length];
        db.prepare('UPDATE vehicles SET driver=? WHERE id=?').run(name, v.id);
        db.prepare('UPDATE opportunities SET driver_name=? WHERE driver_name=?').run(name, v.driver);
        db.prepare('UPDATE opportunities SET delivered_by=? WHERE delivered_by=?').run(name, v.driver);
      }
      db.prepare("UPDATE meta SET v=v+1 WHERE k='version'").run();
      db.prepare("INSERT INTO meta VALUES ('driver_names','1')").run();
    }
    // The food check and delivery details a driver has given in chat so far, as JSON.
    if (!db.prepare("SELECT 1 FROM meta WHERE k='count_details'").get()) {
      db.exec("ALTER TABLE counts ADD COLUMN details TEXT NOT NULL DEFAULT '{}'");
      db.prepare("INSERT INTO meta VALUES ('count_details','1')").run();
    }
    // The latest live location a driver shares. Only the latest is kept, never a trail.
    if (!db.prepare("SELECT 1 FROM meta WHERE k='live_location'").get()) {
      for (const c of ['lat REAL', 'lng REAL', 'accuracy REAL', 'loc_at INTEGER', 'loc_live INTEGER NOT NULL DEFAULT 0', 'sharing INTEGER NOT NULL DEFAULT 0']) db.exec(`ALTER TABLE vehicles ADD COLUMN ${c}`);
      db.exec('ALTER TABLE opportunities ADD COLUMN drop_eta INTEGER');
      db.prepare("INSERT INTO meta VALUES ('live_location','1')").run();
    }
    // The agent's own plan, for the admin to approve.
    if (!db.prepare("SELECT 1 FROM meta WHERE k='approval_plan'").get()) {
      db.exec('ALTER TABLE approvals ADD COLUMN plan TEXT');
      db.prepare("INSERT INTO meta VALUES ('approval_plan','1')").run();
    }
    // Who chose the hunger spot and the driver, and why. "choosing" is set while the AI is being asked.
    if (!db.prepare("SELECT 1 FROM meta WHERE k='chosen_by'").get()) {
      for (const c of ['choosing TEXT', 'choosing_at INTEGER', 'spot_by TEXT', 'driver_by TEXT', 'choice_reason TEXT']) db.exec(`ALTER TABLE opportunities ADD COLUMN ${c}`);
      db.prepare("INSERT INTO meta VALUES ('chosen_by','1')").run();
    }
  });
}

function seed(db, records, adminPassword) {
  if (!adminPassword) {
    adminPassword = newToken(9);
    console.log(`ADMIN_PASSWORD is not set. The starting admin password is: ${adminPassword}`);
  }
  const now = Date.now();
  db.prepare('INSERT INTO admins VALUES (?,?,?)').run('admin', hashPassword(adminPassword), adminPassword.length < 10 ? 1 : 0);
  const d = db.prepare('INSERT INTO donors (id,name,address,pincode,map_link,status,created_at) VALUES (?,?,?,?,?,?,?)');
  for (const r of records.donors) d.run(...r, now);
  const s = db.prepare('INSERT INTO hunger_spots VALUES (?,?,?,?,?,?,?,?,?,?)');
  for (const r of records.hunger_spots) s.run(...r);
  const v = db.prepare("INSERT INTO vehicles (vehicle_number,driver,pass_hash) VALUES (?,?,'')");
  for (const [num, driver] of records.vehicles) v.run(num, driver);
  const k = db.prepare('INSERT INTO distances VALUES (?,?,?,?)');
  const pins = Object.keys(CENTRES).sort();
  for (const a of pins) for (const b of pins) if (a < b) k.run(a, b, roughKm(CENTRES[a], CENTRES[b]), 'Starter estimate');
  db.prepare("INSERT INTO meta VALUES ('last_weekly', ?)").run(String(now));
}
