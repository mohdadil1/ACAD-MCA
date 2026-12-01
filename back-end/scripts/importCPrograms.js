// Bulk-imports a folder of C programs as CodeSnippets under one subject.
//
// Expected layout (one subfolder per topic, numbered for ordering):
//   Programs/
//     01_Introduction_to_C/01_hello_world.c
//     08_Loops/01_while_loop.c
//
// Each file becomes a program titled "08.01 While Loop" under the topic
// "Loops" (the student page groups by topic), inserted in folder/file order
// so programs show in sequence (the page sorts by createdAt).
//
// Safe to re-run: a program already in that topic with the same filename is
// skipped (and given its topic if it predates the topic field).
//
// A flat folder (no topic subfolders) can be imported with --plan, a JSON
// file listing topics in order:
//   [{ "topic": "Stacks", "programs": [{ "file": "Stack_array.c", "title": "Stack Using Array" }] }]
//
// Usage (from back-end/):
//   node scripts/importCPrograms.js "<folder>" --course bca            # dry run: lists subjects / plan
//   node scripts/importCPrograms.js "<folder>" --subject <subjectId>   # dry run for that subject
//   node scripts/importCPrograms.js "<folder>" --subject <subjectId> --apply
//   node scripts/importCPrograms.js "<folder>" --subject <subjectId> --plan plan.json [--apply]

const path = require('path');
const fs = require('fs');
const mongoose = require('mongoose');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

if (process.env.NODE_ENV !== 'production') {
  require('dns').setServers(['8.8.8.8', '1.1.1.1']);
}

const Course = require('../modals/Course');
const Subject = require('../modals/Subject');
const CodeSnippet = require('../modals/CodeSnippet');
const { MAX_CODE_LENGTH } = require('../modals/CodeSnippet');

const args = process.argv.slice(2);
const folder = args.find((a) => !a.startsWith('--'));
const flag = (name) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const apply = args.includes('--apply');
const courseKey = (flag('course') || 'bca').toLowerCase();
const subjectId = flag('subject');
const planFile = flag('plan');

const SMALL_WORDS = new Set(['a', 'an', 'and', 'or', 'of', 'to', 'in', 'on', 'vs', 'the', 'for', 'with']);
const titleCase = (s) => s.replace(/_/g, ' ').trim().split(/\s+/)
  .map((w, i) => (i > 0 && SMALL_WORDS.has(w.toLowerCase()) ? w.toLowerCase() : w.charAt(0).toUpperCase() + w.slice(1)))
  .join(' ');
const splitNumbered = (name) => {
  const m = name.match(/^(\d+)[_\s-]*(.*)$/);
  return m ? { num: m[1], rest: m[2] } : { num: '', rest: name };
};

const collectPrograms = (root) => {
  const programs = [];
  const topics = fs.readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

  for (const topicDir of topics) {
    const { num: topicNum, rest: topicRest } = splitNumbered(topicDir);
    const topic = titleCase(topicRest);
    const files = fs.readdirSync(path.join(root, topicDir))
      .filter((f) => f.toLowerCase().endsWith('.c'))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

    for (const file of files) {
      const { num: fileNum, rest: fileRest } = splitNumbered(path.basename(file, path.extname(file)));
      const prefix = [topicNum, fileNum].filter(Boolean).join('.');
      const code = fs.readFileSync(path.join(root, topicDir, file), 'utf-8');
      programs.push({
        title: `${prefix ? `${prefix} ` : ''}${titleCase(fileRest)}`,
        topic,
        filename: file,
        code,
        source: `${topicDir}/${file}`,
      });
    }
  }
  return programs;
};

const collectFromPlan = (root, plan) => {
  const listed = new Set();
  const programs = [];
  for (const { topic, programs: items } of plan) {
    for (const { file, title } of items) {
      const full = path.join(root, file);
      if (!fs.existsSync(full)) throw new Error(`Plan lists a missing file: ${file}`);
      listed.add(file);
      programs.push({
        title,
        topic,
        filename: path.basename(file),
        code: fs.readFileSync(full, 'utf-8'),
        source: file,
      });
    }
  }
  const unlisted = fs.readdirSync(root).filter((f) => f.toLowerCase().endsWith('.c') && !listed.has(f));
  if (unlisted.length) throw new Error(`Not in the plan: ${unlisted.join(', ')}`);
  return programs;
};

const run = async () => {
  if (!folder || !fs.existsSync(folder)) {
    throw new Error(`Folder not found: ${folder}`);
  }
  const mongoUri = process.env.MONGO_URI || process.env.MONGODB_URI;
  if (!mongoUri) throw new Error('MONGO_URI is not set in back-end/.env');

  const programs = planFile
    ? collectFromPlan(folder, JSON.parse(fs.readFileSync(planFile, 'utf-8')))
    : collectPrograms(folder);
  const tooBig = programs.filter((p) => p.code.length > MAX_CODE_LENGTH || !p.code.trim());
  if (tooBig.length) {
    throw new Error(`Empty or too large (> ${MAX_CODE_LENGTH} chars): ${tooBig.map((p) => p.source).join(', ')}`);
  }
  console.log(`Found ${programs.length} C programs in ${folder}\n`);

  await mongoose.connect(mongoUri);

  if (!subjectId) {
    const course = await Course.findOne({ key: courseKey });
    if (!course) throw new Error(`Course "${courseKey}" not found`);
    const subjects = await Subject.find({ course: course._id }).sort({ semester: 1, subjectName: 1 });
    console.log(`Subjects in ${course.name} -- re-run with --subject <id>:\n`);
    for (const s of subjects) {
      const count = await CodeSnippet.countDocuments({ subject: s._id });
      console.log(`  ${s._id}  sem ${s.semester}  ${s.subjectName}${s.subjectCode ? ` (${s.subjectCode})` : ''}  [${count} programs]`);
    }
    return;
  }

  const subject = await Subject.findById(subjectId).populate('course');
  if (!subject) throw new Error(`Subject ${subjectId} not found`);
  console.log(`Target: ${subject.course?.name} / sem ${subject.semester} / ${subject.subjectName}\n`);

  const existingDocs = await CodeSnippet.find({ subject: subject._id }, 'title filename description topic');
  // Earlier imports stored the topic in `description`; treat that the same.
  const topicOf = (c) => c.topic || c.description;
  const existing = new Map(existingDocs.filter(topicOf).map((c) => [`${topicOf(c)}|${c.filename}`, c]));
  // Programs uploaded by hand through the teacher portal have no topic.
  // Match those by filename and bring their title/topic in line instead of
  // adding a duplicate.
  const untopicked = new Map(existingDocs.filter((c) => !topicOf(c)).map((c) => [c.filename, c]));

  // Explicit, strictly increasing createdAt keeps the display order exact.
  const base = Date.now();
  let added = 0;
  let skipped = 0;
  for (const [i, p] of programs.entries()) {
    const found = existing.get(`${p.topic}|${p.filename}`);
    if (found) {
      skipped += 1;
      if (!found.topic) {
        console.log(`  ${apply ? 'set topic' : 'would set topic'}  ${p.title}   [${p.topic}]`);
        if (apply) {
          const unset = found.description === p.topic ? { description: '' } : {};
          await CodeSnippet.updateOne({ _id: found._id }, { topic: p.topic, ...unset });
        }
      } else {
        console.log(`  skip (exists)  ${p.title}`);
      }
      continue;
    }
    const manual = untopicked.get(p.filename);
    if (manual) {
      untopicked.delete(p.filename);
      skipped += 1;
      console.log(`  ${apply ? 'retitle' : 'would retitle'}  "${manual.title}" -> ${p.title}   [${p.topic}]`);
      if (apply) {
        await CodeSnippet.updateOne({ _id: manual._id }, { title: p.title, topic: p.topic });
      }
      continue;
    }
    console.log(`  ${apply ? 'add' : 'would add'}  ${p.title}   [${p.topic}]`);
    if (apply) {
      const at = new Date(base + i * 1000);
      await CodeSnippet.create({
        subject: subject._id,
        title: p.title,
        topic: p.topic,
        filename: p.filename,
        language: 'c',
        code: p.code,
        createdAt: at,
        updatedAt: at,
      });
    }
    added += 1;
  }
  console.log(`\n${apply ? 'Added' : 'Would add'} ${added}, skipped ${skipped} existing.`);
  if (!apply) console.log('Dry run only -- add --apply to upload.');
};

run()
  .catch((err) => {
    console.error('Error:', err.message);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
