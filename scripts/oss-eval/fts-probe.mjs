import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync(':memory:');
console.log('sqlite', db.prepare('select sqlite_version() v').get().v);
console.log('opts', db.prepare("select group_concat(compile_options, ',') o from pragma_compile_options where compile_options like '%FTS%' or compile_options like '%ICU%'").get().o);
db.exec("create virtual table t using fts5(body, tokenize='trigram')");
db.exec("create virtual table u using fts5(body)");
const rows = ['明日の夕方に牛乳を買う','来週金曜日は歯医者の予約','エアコンを消して','東京タワーに行った'];
for (const r of rows) { db.prepare('insert into t(body) values (?)').run(r); db.prepare('insert into u(body) values (?)').run(r); }
for (const q of ['牛乳','夕方','歯医者','エアコン','東京タワー','金曜日']) {
  const m = db.prepare('select body from t where t match ?').all(`"${q}"`).map(r=>r.body);
  const l = db.prepare('select body from t where body like ?').all(`%${q}%`).map(r=>r.body);
  const u = db.prepare('select body from u where u match ?').all(`"${q}"`).map(r=>r.body);
  console.log(q, q.length+'chars', 'trigram MATCH:', JSON.stringify(m), '| trigram LIKE:', JSON.stringify(l), '| unicode61 MATCH:', JSON.stringify(u));
}
