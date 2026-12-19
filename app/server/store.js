import fs from 'node:fs';
import path from 'node:path';
import { dayKey, readJSON, writeJSON, logf } from './util.js';

export class Store {
  constructor(paths) {
    this.paths = paths;
    this.incFile = path.join(paths.data, 'incidents.json');
    this.jourFile = path.join(paths.data, 'journal.json');
    this.stateFile = path.join(paths.data, 'state.json');
    this.incidents = readJSON(this.incFile, []);
    this.journal = readJSON(this.jourFile, []);
    this.state = readJSON(this.stateFile, {});
    this.seen = new Set(this.journal.filter(j => j.key).map(j => j.key));
    this.dirty = { inc: false, jour: false, state: false };
    this.bucketLines = [];
    this.seq = Date.now();
    this.timer = setInterval(() => this.flush(), 10000);
    this.timer.unref();
  }

  nextId(prefix) {
    this.seq++;
    return prefix + this.seq.toString(36);
  }

  addJournal(entry) {
    if (entry.key && this.seen.has(entry.key)) return null;
    const e = Object.assign({ id: this.nextId('j') }, entry);
    if (e.key) this.seen.add(e.key);
    let i = this.journal.length;
    while (i > 0 && this.journal[i - 1].ts > e.ts) i--;
    this.journal.splice(i, 0, e);
    this.dirty.jour = true;
    return e;
  }

  saveIncident(inc) {
    const i = this.incidents.findIndex(x => x.id === inc.id);
    if (i >= 0) this.incidents[i] = inc;
    else this.incidents.push(inc);
    this.dirty.inc = true;
  }

  removeIncident(id) {
    const i = this.incidents.findIndex(x => x.id === id);
    if (i >= 0) { this.incidents.splice(i, 1); this.dirty.inc = true; }
  }

  setState(k, v) {
    this.state[k] = v;
    this.dirty.state = true;
  }

  addBucket(b) {
    this.bucketLines.push(b);
  }

  readDay(day) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return [];
    const file = path.join(this.paths.days, day + '.jsonl');
    const out = [];
    try {
      for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
        if (!line) continue;
        try { out.push(JSON.parse(line)); } catch {}
      }
    } catch {}
    for (const b of this.bucketLines) if (dayKey(b.t) === day) out.push(b);
    return out;
  }

  days() {
    try {
      return fs.readdirSync(this.paths.days).filter(n => n.endsWith('.jsonl')).map(n => n.slice(0, 10)).sort();
    } catch { return []; }
  }

  prune(keepDays, incidentDays) {
    const limit = Date.now() - keepDays * 86400000;
    const incLimit = incidentDays ? Math.max(limit, Date.now() - incidentDays * 86400000) : limit;
    const before = this.incidents.length;
    this.incidents = this.incidents.filter(x => (x.end || x.start) >= incLimit || x.ongoing);
    if (this.incidents.length !== before) this.dirty.inc = true;
    const jb = this.journal.length;
    this.journal = this.journal.filter(x => x.ts >= limit);
    if (this.journal.length !== jb) {
      this.dirty.jour = true;
      this.seen = new Set(this.journal.filter(j => j.key).map(j => j.key));
    }
    const cut = dayKey(limit);
    for (const d of this.days()) {
      if (d < cut) try { fs.unlinkSync(path.join(this.paths.days, d + '.jsonl')); } catch {}
    }
  }

  clearIncidents() {
    const before = this.incidents.length;
    this.incidents = this.incidents.filter(x => x.ongoing);
    this.dirty.inc = true;
    this.flush();
    return before - this.incidents.length;
  }

  clearAll() {
    this.incidents = [];
    this.journal = [];
    this.seen = new Set();
    this.bucketLines = [];
    for (const d of this.days()) try { fs.unlinkSync(path.join(this.paths.days, d + '.jsonl')); } catch {}
    this.dirty = { inc: true, jour: true, state: true };
    this.flush();
  }

  flush() {
    try {
      if (this.bucketLines.length) {
        const byDay = {};
        for (const b of this.bucketLines) (byDay[dayKey(b.t)] ||= []).push(JSON.stringify(b));
        for (const [d, lines] of Object.entries(byDay)) fs.appendFileSync(path.join(this.paths.days, d + '.jsonl'), lines.join('\n') + '\n');
        this.bucketLines = [];
      }
      if (this.dirty.inc) { writeJSON(this.incFile, this.incidents); this.dirty.inc = false; }
      if (this.dirty.jour) { writeJSON(this.jourFile, this.journal); this.dirty.jour = false; }
      if (this.dirty.state) { writeJSON(this.stateFile, this.state); this.dirty.state = false; }
    } catch (e) {
      logf('store flush: ' + e.message);
    }
  }
}
