/**
 * Live discussion attendance
 *
 * A web app backed by this spreadsheet. TAs mark each student Here or Absent in the app, note anyone
 * who came late or left early (and by how many minutes), and flag group trouble: a student not
 * participating, a group arguing, or anything else, with an optional note.
 *
 * Each class day gets its own tab (e.g. "Fri 9/11") listing every student in every section, created
 * the first time anyone marks a student that day. Flags go on the "Flags" tab, one row per flag.
 * Every change is also appended to the "Change log" tab, so anything that gets overwritten can
 * always be recovered.
 *
 * The student list comes from the "Roster" tab (Section, Table, Group, Student, plus Canvas ID
 * columns). Roster → Update from Canvas builds and updates it from a Canvas gradebook export; you
 * can also edit it by hand. The app picks up a change within a minute.
 *
 * The sections, with each one's time and room, come from the "Sections" tab.
 * It starts out as COURSE.sections in Settings.gs; after that, the tab rules:
 * add, remove or change a section there and the app follows within a minute.
 *
 * Your course's settings are in Settings.gs. Updates replace this file and
 * Index.html but never Settings.gs, so the settings stay put.
 */

var SECTIONS_TAB = 'Sections';
var SECTIONS_HEADER = ['Section', 'Starts', 'Ends', 'Room'];
var SECTION_MINUTES = 50;      // used for a section whose Ends cell is blank
// The "Sections" tab starts out as COURSE.sections (Settings.gs); after that, the tab rules.
var ROSTER_TAB = 'Roster';
var LOG_TAB = 'Change log';
var FLAGS_TAB = 'Flags';
var FLAGS_HEADER = ['Class day', 'Section', 'Table', 'Group', 'Flag', 'Student', 'Note', 'Flagged by', 'When'];
var DAY_HEADER = ['Section', 'Table', 'Group', 'Student', 'Attendance', 'Entered by', 'Updated', 'Late', 'Late changed',
                  'Minutes late', 'Left early', 'Left changed', 'Minutes early'];
var HERE = 'Here';
var ABSENT = 'Absent';
var LATE_MARK = 'Late';
var LEFT_MARK = 'Left early';
// Flags. A student flag is on one student; a group flag is on a whole group (the students at one table with one
// group letter). Index.html shows these labels, so change them there too.
var STUDENT_FLAGS = ['Not participating', 'Other'];
var GROUP_FLAGS = ['Group arguing', 'Other (group)'];
var NOTE_MAX = 300;            // characters in a flag's note
var TA_TAB = 'TA Schedule';
var ACCESS_TAB = 'TA access';
var ACCESS_HEADER = ['Email', 'Who', 'Note'];
var ACCESS_LOG_TAB = 'Access log';
var ACCESS_LOG_HEADER = ['When', 'Email', 'What happened'];
var LOG_HEADER = ['When', 'Class day', 'Section', 'Student', 'Before', 'After', 'Entered by'];
var CONFLICT_TAB = 'Not saved';   // saves refused because someone else changed that student first
var CONFLICT_HEADER = ['When', 'Class day', 'Section', 'Student', 'Kept', 'Kept (entered by)', 'Not saved',
                       'Not saved (from)'];
var BATCH_MAX = 100;          // changes in one saveChanges request (the app sends at most 40)
var DAY_CACHE_SECONDS = 20;    // edits made directly in the sheet reach the app within this long
var ROWS_CACHE_SECONDS = 21600; // where each student's row is on a day tab (checked on every use; 6 h is the most)
var PART_READ_MAX = 300;        // a save reads just its students' rows when they're within this many rows of each other
var ROSTER_CACHE_SECONDS = 60;
var ACCESS_CACHE_SECONDS = 60; // a change to the TA access tab takes effect within this long
var DENY_QUIET_SECONDS = 600;  // one person's blocked tries are logged at most this often
var WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function doGet() {
  var problem = courseProblem_();
  if (problem) {
    return HtmlService.createHtmlOutput('<p style="font:16px/1.5 sans-serif;max-width:34em;margin:40px auto">' +
      '<b>The course settings (Settings.gs) need fixing.</b><br>' + escapeHtml_(problem) + '</p>')
      .setTitle('Attendance: setup problem');
  }
  var email = normEmail_(currentEmail_());
  if (!email || !allowedEmails_()[email]) {
    logDenied_(email);
    return denyPage_(email);
  }
  var page = HtmlService.createTemplateFromFile('Index');
  page.courseName = COURSE.name;
  page.courseJson = courseJson_();
  return page.evaluate()
    .setTitle(COURSE.name + ' Attendance')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

/** The COURSE block for the page. Written into a <script>, so nothing in it can close the tag. */
function courseJson_() {
  return JSON.stringify({
    classDays: COURSE.classDays,
    firstDay: COURSE.firstDay,
    lastDay: COURSE.lastDay,
    minuteSteps: minuteSteps_(),
    storageKey: String(COURSE.name).toLowerCase().replace(/[^a-z0-9]+/g, '') || 'attendance'
  }).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

/**
 * The Late and Left early buttons' choices, in minutes; the last means that many or more.
 * COURSE.minuteSteps, or, in a Settings file from the grading version, the minutes of its lateSteps.
 */
function minuteSteps_() {
  if (Array.isArray(COURSE.minuteSteps) && COURSE.minuteSteps.length) return COURSE.minuteSteps;
  if (Array.isArray(COURSE.lateSteps) && COURSE.lateSteps.length) {
    return COURSE.lateSteps.map(function (s) { return Array.isArray(s) ? s[0] : s; });
  }
  return [5, 10, 15, 20, 25, 26];
}

/** What's wrong with the COURSE block in Settings.gs, in words, or '' if nothing is. */
function courseProblem_() {
  if (typeof COURSE === 'undefined') {
    return 'There\'s no course settings file. In Apps Script, add a script file named Settings and paste ' +
      'Settings.gs from the kit into it.';
  }
  var c = COURSE;
  var isDate = function (s) { return /^\d{4}-\d{2}-\d{2}$/.test(String(s)) && !isNaN(utcDay_(s)); };
  if (!c || !String(c.name || '').trim()) return 'name is empty. Put the course name in quotes, e.g. \'EMA 303\'.';
  if (!Array.isArray(c.sections) || !c.sections.length) {
    return 'sections needs at least one section, e.g. [[\'DIS301\', \'9:55 AM\', \'10:45 AM\', \'Room 101\']].';
  }
  var seen = {};
  for (var i = 0; i < c.sections.length; i++) {
    var row = Array.isArray(c.sections[i]) ? c.sections[i] : [c.sections[i]];
    var id = sectionName_(row[0]);
    if (!id) return 'sections: "' + row[0] + '" should be a short name of letters and numbers, like DIS301.';
    if (seen[id.toUpperCase()]) return 'sections lists ' + id + ' twice.';
    seen[id.toUpperCase()] = true;
    for (var k = 1; k <= 2; k++) {
      if (row[k] !== undefined && row[k] !== null && String(row[k]).trim() !== '' && clockMinutes_(row[k]) === null) {
        return 'sections: ' + id + '\'s ' + (k === 1 ? 'start' : 'end') + ' time "' + row[k] + '" should look like ' +
          '\'9:55 AM\' (or \'\' for none).';
      }
    }
  }
  if (!Array.isArray(c.classDays) || !c.classDays.length) return 'classDays needs at least one weekday, e.g. [\'Wed\'].';
  for (i = 0; i < c.classDays.length; i++) {
    if (WEEKDAYS.indexOf(c.classDays[i]) < 0) {
      return 'classDays: "' + c.classDays[i] + '" isn\'t one of ' + WEEKDAYS.join(', ') + ' (three letters, capital first).';
    }
  }
  if (!isDate(c.firstDay)) return 'firstDay should look like \'2027-01-20\' (year-month-day, in quotes).';
  if (!isDate(c.lastDay)) return 'lastDay should look like \'2027-04-30\' (year-month-day, in quotes).';
  if (utcDay_(c.lastDay) < utcDay_(c.firstDay)) return 'lastDay is before firstDay.';
  if (!classDays_().length) return 'No ' + c.classDays.join(' or ') + ' falls between firstDay and lastDay.';
  var steps = minuteSteps_();
  for (i = 0; i < steps.length; i++) {
    if (!(steps[i] > 0) || Math.floor(steps[i]) !== steps[i]) {
      return 'minuteSteps: each step is a whole number of minutes, e.g. [5, 10, 15, 20, 25, 26].';
    }
    if (i && steps[i] <= steps[i - 1]) return 'minuteSteps: list the minutes from smallest to largest.';
  }
  return '';
}

/** "2026-09-02" -> that day at midnight UTC, in ms. */
function utcDay_(s) {
  var p = String(s).split('-').map(Number);
  return Date.UTC(p[0], p[1] - 1, p[2]);
}

/** A section's name, trimmed, if it's letters, numbers and spaces (up to 12 characters, like DIS301); '' if not. */
function sectionName_(v) {
  var s = String(v === null || v === undefined ? '' : v).trim();
  return /^[A-Za-z0-9 ]{1,12}$/.test(s) ? s : '';
}

/**
 * COURSE.sections as rows for the Sections tab: [section, starts, ends, room].
 * A plain 'DIS301' (how Settings.gs listed sections before Dec 2026) gets no time or room.
 */
function sectionDefaults_() {
  var problem = courseProblem_();
  if (problem) throw new Error('The course settings (Settings.gs) need fixing. ' + problem);
  return COURSE.sections.map(function (s) {
    var r = Array.isArray(s) ? s : [s];
    return [0, 1, 2, 3].map(function (i) { return r[i] === undefined || r[i] === null ? '' : String(r[i]).trim(); });
  });
}

/** Everything the app needs on first load. */
function init() {
  requireTa_();
  var ss = SpreadsheetApp.getActive();
  return {
    sections: sections_(),
    roster: rosterData_(),
    tas: taScheduleData_(),
    me: currentEmail_(),
    sheetUrl: ss.getUrl()
  };
}

/** {DIS301: [[name, table, group], ...], ...} in Roster-tab order. */
function getRoster() {
  requireTa_();
  return rosterData_();
}

function rosterData_() {
  var cache = CacheService.getScriptCache();
  var hit = cache.get('roster');
  if (hit) return JSON.parse(hit);

  var sheet = SpreadsheetApp.getActive().getSheetByName(ROSTER_TAB);
  if (!sheet) throw new Error('The spreadsheet has no "Roster" tab.');
  var values = sheet.getDataRange().getValues();
  var header = values[0].map(function (h) { return String(h).trim().toLowerCase(); });
  var col = {
    section: header.indexOf('section'),
    table: header.indexOf('table'),
    group: header.indexOf('group'),
    student: header.indexOf('student')
  };
  if (col.section < 0 || col.student < 0) {
    throw new Error('The Roster tab needs "Section" and "Student" columns in row 1.');
  }

  var roster = {};
  sectionIds_().forEach(function (s) { roster[s] = []; });
  for (var i = 1; i < values.length; i++) {
    var section = normSection_(values[i][col.section]);
    var name = String(values[i][col.student]).trim();
    if (!section || !name) continue;
    roster[section].push([
      name,
      col.table < 0 ? '' : tableValue_(values[i][col.table]),
      col.group < 0 ? '' : String(values[i][col.group]).trim().toUpperCase()
    ]);
  }
  cache.put('roster', JSON.stringify(roster), ROSTER_CACHE_SECONDS);
  return roster;
}

/**
 * One class day: {v, marks, flags}.
 *   marks: {"DIS301|Name": [attendance, enteredBy, updatedMs, table, group, late, lateChangedMs, minutesLate,
 *           leftEarly, leftChangedMs, minutesEarly]}
 *   flags: {"s|DIS301|Name": [flag, note, flaggedBy, whenMs, table, group],
 *           "g|DIS301|4|A": [flag, note, flaggedBy, whenMs, table, group, students]}
 * Pass back the version from the previous call; if nothing changed, only {v} comes back.
 */
function getDay(date, knownVersion) {
  requireTa_();
  checkDate_(date);
  // Most polls: nothing changed since this device's copy, so don't unpack the day at all.
  if (knownVersion && CacheService.getScriptCache().get(cacheKeys_(date)[0]) === knownVersion) return { v: knownVersion };
  var state = dayState_(date);
  if (knownVersion && knownVersion === state.v) return { v: state.v };
  var d = JSON.parse(state.d);
  return { v: state.v, marks: d.m, flags: d.f };
}

/**
 * Saves changes from the app: list = [{kind, ...}], where kind is 'att' (Here or Absent), 'late', 'left', 'flag' (one
 * student) or 'gflag' (a whole group), and the rest is what the single call for that kind takes (saveAttendance,
 * setLate, setLeft, setFlag, setGroupFlag, below). The app sends everything it has waiting in one request, so a
 * group's All here is one request, not one per student. Every save waits its turn for the one lock, and with 16 people
 * marking at the start of class, one request per student would queue up for minutes. A request takes the lock once,
 * reads the day tab once, and writes the Change log, the flush and the cache once for all its changes.
 *
 * Answers one result per change, in order: what the single call would answer, or {error} for a change that couldn't
 * be saved (the others still are).
 */
function saveChanges(list) {
  requireTa_();
  if (!Array.isArray(list)) throw new Error('Nothing to save.');
  if (list.length > BATCH_MAX) {
    throw new Error('Too many changes in one request: ' + list.length + ' (at most ' + BATCH_MAX + ').');
  }
  return runChanges_(list, false);
}

/**
 * Mark one student Here or Absent. p = {date, section, student, att, was, table, group, by}; att '' clears it.
 *
 * p.was lists what the app expects the cell to hold right now: what it was showing, plus its own saves for that
 * student that are still on the way. If the cell holds anything else, entered by someone else, they got there
 * first: theirs stays, this one isn't written, and the answer says so (conflict: true) and carries theirs. So a
 * save that sat on a phone without a connection can't land later on top of what another TA entered in the
 * meantime (this happened to grades on Fri 11/13). A TA's own earlier mark never blocks them.
 *
 * The app sends its changes through saveChanges now; this and the other single calls stay for a page that was
 * already open when a new version went live.
 */
function saveAttendance(p) {
  requireTa_();
  return runChanges_([withKind_(p, 'att')], true)[0];
}

/**
 * Flag (or unflag) a student as late. p = {date, section, student, late, minutes, was, table, group, by}.
 * The flag shows in the day tab's Late column, and how late (1–5, 6–10, … 26+) in its Minutes late column.
 */
function setLate(p) {
  requireTa_();
  return runChanges_([withKind_(p, 'late')], true)[0];
}

/** The same for leaving early: p = {date, section, student, left, minutes, was, ...}; Left early / Minutes early. */
function setLeft(p) {
  requireTa_();
  return runChanges_([withKind_(p, 'left')], true)[0];
}

// The two flags that carry minutes: where each lives on a day tab, and how the Change log words it.
var TIMED = {
  late: { col: 8, mark: LATE_MARK, on: 'late', off: 'not late' },
  left: { col: 11, mark: LEFT_MARK, on: 'left early', off: 'didn\'t leave early' }
};

function withKind_(p, kind) {
  var o = {};
  Object.keys(p || {}).forEach(function (k) { o[k] = p[k]; });
  o.kind = kind;
  return o;
}

/** {date: {"DIS301|Name": true}}: the day-tab rows a list of changes writes (Here/Absent, Late, Left early). */
function touchedRows_(list) {
  var out = {};
  (Array.isArray(list) ? list : []).forEach(function (p) {
    if (!p || (p.kind !== 'att' && p.kind !== 'late' && p.kind !== 'left')) return;
    try {
      checkDate_(p.date);
      var key = checkSection_(p.section) + '|' + checkStudent_(p.student);
      (out[p.date] = out[p.date] || {})[key] = true;
    } catch (e) {}                           // applyChange_ reports it
  });
  return out;
}

/**
 * Applies changes, holding the lock the whole time. A single call (one of the old one-change functions) throws when
 * its change can't be saved, as it always has; saveChanges answers {error} for that change and saves the rest.
 *
 * Everyone else waits while a request holds the lock, so it does as few trips to the spreadsheet as it can. Timed on
 * Google (12/21/2026, a 922-student day): finding a tab takes about 0.1 s, reading a whole day tab 0.3 s, and
 * writing 0.2 s, and a read made after a write first sends that write on a trip of its own. So a request finds its
 * tabs before it takes the lock, makes its reads first (only its own students' rows, when it can), and sends all its
 * writes in one trip at the end. Finding a tab reads no cells, so nothing found before the lock can be out of date.
 */
function runChanges_(list, single) {
  var who = currentEmail_();
  var ss = SpreadsheetApp.getActive();
  var touched = touchedRows_(list);
  var tabs = {};
  Object.keys(touched).forEach(function (date) { tabs[date] = ss.getSheetByName(tabName_(date)); });
  var logSheet = ss.getSheetByName(LOG_TAB);
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    // The open request: the tabs it has read, and what it still has to write once its changes are done.
    var b = { ss: ss, who: who, tabs: tabs, days: {}, log: [], logSheet: logSheet, logAt: 0, conflicts: [], cache: {} };
    var out = [];
    try {
      // The reads: each day tab's rows for this request, then where the Change log's next row is.
      Object.keys(touched).forEach(function (date) {
        try {
          loadDay_(b, date, Object.keys(touched[date]));
        } catch (e) {}                       // its changes run into it again, and report it
      });
      if (logSheet) b.logAt = logSheet.getLastRow() + 1;
      list.forEach(function (p) {
        if (single) {
          out.push(applyChange_(b, p));
          return;
        }
        try {
          out.push(applyChange_(b, p));
        } catch (e) {
          out.push({ error: String(e && e.message ? e.message : e) });
        }
      });
    } finally {
      finishChanges_(b);
    }
    return out;
  } finally {
    lock.releaseLock();
  }
}

/** One change. Writes the day tab or the Flags tab; the Change log, the Not saved tab and the cache wait for finishChanges_. */
function applyChange_(b, p) {
  if (!p || typeof p !== 'object') throw new Error('Not a change.');
  checkDate_(p.date);
  var section = checkSection_(p.section);
  var who = b.who || String(p.by || '').trim().slice(0, 60);
  if (p.kind === 'att') return markChange_(b, p, section, who);
  if (p.kind === 'late') return timedChange_(b, p, section, who, TIMED.late, p.late === true);
  if (p.kind === 'left') return timedChange_(b, p, section, who, TIMED.left, p.left === true);
  if (p.kind === 'flag') {
    var student = checkStudent_(p.student);
    var flag = checkFlag_(p.flag, STUDENT_FLAGS);
    var place = { table: tableValue_(p.table), group: String(p.group || '').trim().slice(0, 2).toUpperCase() };
    return flagChange_(b, p, who, { section: section, student: student, group: false }, flag, place);
  }
  if (p.kind === 'gflag') {
    var table = tableValue_(p.table);
    if (table === '') throw new Error('Missing table.');
    var group = String(p.group || '').trim().slice(0, 2).toUpperCase();
    var groupFlag = checkFlag_(p.flag, GROUP_FLAGS);
    var names = groupMembers_(p.date, section, table, group);
    return flagChange_(b, p, who, { section: section, table: table, groupLetter: group, group: true, names: names },
                       groupFlag, { table: table, group: group });
  }
  throw new Error('Unknown kind of change: ' + p.kind);
}

/** Here, Absent, or '' (cleared). See saveAttendance for p.was. */
function markChange_(b, p, section, who) {
  var student = checkStudent_(p.student);
  var att = parseAttendance_(p.att);
  var at = dayRow_(b, p.date, section, student, p);
  var now = new Date();
  var current = attendanceValue_(at.values[4]);
  var lastBy = String(at.values[5] || '');
  if (beatenTo_(current, att, p.was, lastBy, who)) {
    b.conflicts.push([now, p.date, section, student, current, lastBy, att, who]);
    return { att: current, by: lastBy, t: timeValue_(at.values[6]), conflict: true, byName: taName_(lastBy) };
  }
  writeCells_(at, 5, [att, safeText_(who), now]);
  if (current !== att) b.log.push([now, p.date, section, student, current, att, who]);
  var entry = markEntry_(at.values, at.table, at.group);
  entry[1] = who;
  cacheChange_(b, p.date, 'm', section + '|' + student, entry);
  return { att: att, by: who, t: now.getTime() };
}

/**
 * Late and Left early work alike. p.was works the way it does for saveAttendance, as timedKey_ strings: a flag
 * someone else changed first is kept. (The day tab doesn't record who set it, so a TA's own earlier change gets
 * no exception here.)
 */
function timedChange_(b, p, section, who, kind, on) {
  var student = checkStudent_(p.student);
  var minutes = on ? minuteStep_(p.minutes) : '';
  var c = kind.col - 1;     // its first column, counted from 0
  var at = dayRow_(b, p.date, section, student, p);
  if (!at.day.columnsChecked) {
    ensureColumns_(at.sheet);
    at.day.columnsChecked = true;
  }
  var wasOn = isMark_(at.values[c], kind.mark), wasMinutes = minuteStep_(at.values[c + 2]);
  var before = timedText_(kind, wasOn, wasMinutes);
  var after = timedText_(kind, on, minutes);
  var now = new Date();
  if (Array.isArray(p.was) && timedKey_(wasOn, wasMinutes) !== timedKey_(on, minutes) &&
      p.was.slice(0, 20).map(String).indexOf(timedKey_(wasOn, wasMinutes)) < 0) {
    b.conflicts.push([now, p.date, section, student, before, '', after, who]);
    return { on: wasOn, minutes: wasMinutes, t: timeValue_(at.values[c + 1]), conflict: true, byName: '' };
  }
  // The time is kept even when the flag is cleared, so the newest change always wins in the app.
  at.sheet.getRange(at.row, kind.col + 2).setNumberFormat('@');    // plain text, so "1–5" can't turn into a date
  writeCells_(at, kind.col, [on ? kind.mark : '', now, minutesCell_(minutes)]);
  if (before !== after) b.log.push([now, p.date, section, student, before, after, who]);
  cacheChange_(b, p.date, 'm', section + '|' + student, markEntry_(at.values, at.table, at.group));
  return { on: on, minutes: minutes, t: now.getTime() };
}

/**
 * Flag one student, change the flag or its note, or clear it (flag ''). p = {date, section, student, flag, note,
 * was, table, group, by}. The flag is a row on the Flags tab; clearing it removes the row (the Change log keeps it).
 * p.was lists the flags the app expects (as for saveAttendance), so a flag another TA changed first is kept.
 */
function setFlag(p) {
  requireTa_();
  return runChanges_([withKind_(p, 'flag')], true)[0];
}

/**
 * Flag a whole group: the students at one table with one group letter (or the whole table, if it has no groups).
 * p = {date, section, table, group, flag, note, was, by}. One row on the Flags tab names every student in it.
 */
function setGroupFlag(p) {
  requireTa_();
  return runChanges_([withKind_(p, 'gflag')], true)[0];
}

/**
 * Who was in a group on a class day. For a day that's over, that day's tab says: it keeps where everyone sat that
 * day, so a flag raised or edited after a regroup still names the students who were in the group then (the app
 * draws old days the same way). Otherwise, or when that tab doesn't have the group, the Roster tab.
 */
function groupMembers_(date, section, table, group) {
  var sheet = isPast_(date) ? SpreadsheetApp.getActive().getSheetByName(tabName_(date)) : null;
  if (sheet && sheet.getLastRow() >= 2) {
    var names = sheet.getRange(2, 1, sheet.getLastRow() - 1, 4).getValues().filter(function (r) {
      return normSection_(r[0]) === section && String(tableValue_(r[1])) === String(table) &&
        String(r[2]).trim().toUpperCase() === group;
    }).map(function (r) { return String(r[3]).replace(/^'/, '').trim(); }).filter(Boolean);
    if (names.length) return names;
  }
  return (rosterData_()[section] || []).filter(function (r) {
    return String(r[1]) === String(table) && r[2] === group;
  }).map(function (r) { return r[0]; });
}

/** True for a class day ("2026-09-11") before today, in the script's time zone. */
function isPast_(date) {
  return String(date) < Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
}

function flagChange_(b, p, who, target, flag, place) {
  var note = flag ? cleanNote_(p.note) : '';
  var label = tabName_(p.date);
  var section = target.section;
  var name = target.group ? groupName_(place.table, place.group) : target.student;
  var key = target.group ? groupKey_(section, place.table, place.group) : 's|' + section + '|' + target.student;

  var sheet = flagsTab_(b.ss);
  var rows = flagRows_(sheet).filter(function (f) {
    return f.day === label && f.section === section && f.isGroup === target.group &&
      (target.group ? String(f.table) === String(place.table) && f.group === place.group : f.student === target.student);
  });
  var cur = rows[0] || { flag: '', note: '', by: '', when: 0 };
  var now = new Date();
  if (Array.isArray(p.was) && cur.flag !== flag && p.was.slice(0, 20).map(String).indexOf(cur.flag) < 0 &&
      (!cur.by || normEmail_(cur.by) !== normEmail_(who))) {
    b.conflicts.push([now, p.date, section, name, flagText_(cur.flag, cur.note), cur.by, flagText_(flag, note), who]);
    return { flag: cur.flag, note: cur.note, by: cur.by, t: cur.when, conflict: true, byName: taName_(cur.by) };
  }
  var students = target.group ? target.names.join('; ') : target.student;
  if (!flag) {
    rows.slice().reverse().forEach(function (f) { sheet.deleteRow(f.row); });   // bottom first, so rows don't shift
  } else {
    var at = rows.length ? rows[0].row : Math.max(sheet.getLastRow(), 1) + 1;
    sheet.getRange(at, 1).setNumberFormat('@');     // keep "Fri 9/11" as text, not a date
    keepTablesText_(sheet, at, 3, [place.table]);
    sheet.getRange(at, 1, 1, FLAGS_HEADER.length).setValues([[label, section, place.table, place.group, flag,
      safeText_(students), safeText_(note), safeText_(who), now]]);
  }
  var before = flagText_(cur.flag, cur.note), after = flagText_(flag, note);
  if (before !== after) b.log.push([now, p.date, section, name, before, after, who]);
  cacheChange_(b, p.date, 'f', key, flag
    ? [flag, note, who, now.getTime(), place.table, place.group].concat(target.group ? [students] : [])
    : null);
  return { flag: flag, note: note, by: who, t: now.getTime() };
}

/**
 * Who covers what on each class day:
 * {"Wed|DIS301": {blocks: [[1, 4, "Rivera"], ...], lead: "Okafor", support: "Lindgren"}}.
 * Comes from the Roster tab's "TA" column, or "Wed TA", "Fri TA", "Wed Lead", ... columns, so it updates with the
 * roster import. A "TA Schedule" tab (workbook layout) is used only if the Roster tab has no TA columns.
 * Display only: nothing in the spreadsheet depends on it.
 */
function getTaSchedule() {
  requireTa_();
  return taScheduleData_();
}

function taScheduleData_() {
  var cache = CacheService.getScriptCache();
  var hit = cache.get('tas');
  if (hit) return JSON.parse(hit);
  var out = tasFromRoster_() || tasFromTab_();
  cache.put('tas', JSON.stringify(out), ROSTER_CACHE_SECONDS);
  return out;
}

function tasFromRoster_() {
  var sheet = SpreadsheetApp.getActive().getSheetByName(ROSTER_TAB);
  if (!sheet) return null;
  var values = sheet.getDataRange().getValues();
  var header = values[0].map(function (h) { return String(h).trim().toLowerCase(); });
  var sectionCol = header.indexOf('section');
  var tableCol = header.indexOf('table');
  // A "Wed TA" column covers Wednesdays; a plain "TA" column covers every class day without its own.
  var colFor = function (day, role) {
    var c = header.indexOf(day.toLowerCase() + ' ' + role);
    return c >= 0 ? c : header.indexOf(role);
  };
  if (!COURSE.classDays.some(function (day) { return colFor(day, 'ta') >= 0; })) return null;
  var out = {};
  COURSE.classDays.forEach(function (day) {
    var taCol = colFor(day, 'ta');
    var leadCol = colFor(day, 'lead');
    var supportCol = colFor(day, 'support');
    if (taCol < 0) return;
    var bySection = {};
    for (var i = 1; i < values.length; i++) {
      var section = normSection_(values[i][sectionCol]);
      var table = tableCol < 0 ? '' : tableValue_(values[i][tableCol]);    // 4, or a named table like "20a"
      if (!section || table === '' || table === 0) continue;
      var slot = bySection[section] = bySection[section] || { tables: {}, lead: '', support: '' };
      var ta = String(values[i][taCol]).trim();
      if (ta) slot.tables[table] = ta;
      if (leadCol >= 0 && !slot.lead) slot.lead = String(values[i][leadCol]).trim();
      if (supportCol >= 0 && !slot.support) slot.support = String(values[i][supportCol]).trim();
    }
    Object.keys(bySection).forEach(function (section) {
      var slot = bySection[section];
      // Runs of neighboring tables (in table order: 1, 2, … 19, then 20a, 20b, …) with the same TA. A run never
      // crosses from numbered tables to named ones, so named tables get blocks of their own ("Tables 20a–24a").
      var blocks = [];
      Object.keys(slot.tables).map(tableValue_).sort(cmpTable_).forEach(function (t) {
        var run = blocks[blocks.length - 1];
        if (run && run[2] === slot.tables[t] && typeof run[1] === typeof t) run[1] = t;
        else blocks.push([t, t, slot.tables[t]]);
      });
      out[day + '|' + section] = { blocks: blocks, tables: slot.tables, lead: slot.lead, support: slot.support };
    });
  });
  return out;
}

/**
 * Fallback: a "TA Schedule" tab laid out like the workbook's. Row 1 holds TA names from column C on;
 * each following row starts with a class weekday (Wed, Fri, ...), names the section in column B, and a TA's cell reads
 * "1 to 4" (a table block), "Lead", or "Support".
 */
function tasFromTab_() {
  var out = {};
  var sheet = SpreadsheetApp.getActive().getSheetByName(TA_TAB);
  if (!sheet || sheet.getLastRow() < 2) return out;
  var values = sheet.getDataRange().getValues();
  var tas = values[0].map(function (v) { return String(v).trim(); });
  for (var i = 1; i < values.length; i++) {
    var day = String(values[i][0]).trim().match(new RegExp('^(' + COURSE.classDays.join('|') + ')\\b'));
    var section = normSection_(values[i][1]);
    if (!day || !section) continue;
    var slot = { blocks: [], lead: '', support: '' };
    for (var j = 2; j < values[i].length; j++) {
      var role = String(values[i][j]).trim();
      if (!role || !tas[j]) continue;
      var block = role.match(/^(\d+)\s*(?:to|-|–)\s*(\d+)$/i);
      if (block) slot.blocks.push([Number(block[1]), Number(block[2]), tas[j]]);
      else if (/^lead$/i.test(role)) slot.lead = tas[j];
      else if (/^support$/i.test(role)) slot.support = tas[j];
    }
    slot.blocks.sort(function (a, b) { return a[0] - b[0]; });
    out[day[1] + '|' + section] = slot;
  }
  return out;
}

// ---------------------------------------------------------------- Sections

var sectionsMemo_ = null;      // one read (or cache hit) per run: the roster calls this once per student

/**
 * The "Sections" tab, top to bottom:
 * [{id: 'DIS301', start: 465, end: 515, starts: '7:45 AM', ends: '8:35 AM', room: 'Room 101'}].
 * start and end are minutes after midnight (null if the cell can't be read as a time; starts/ends keep the
 * text as typed, so the app can still show it).
 */
function sections_() {
  if (sectionsMemo_) return sectionsMemo_;
  var cache = CacheService.getScriptCache();
  var hit = cache.get('sections');
  if (hit) return (sectionsMemo_ = JSON.parse(hit));

  var sheet = sectionsTab_(SpreadsheetApp.getActive());
  var last = sheet.getLastRow();
  var values = last < 2 ? [] : sheet.getRange(2, 1, last - 1, SECTIONS_HEADER.length).getDisplayValues();
  var out = [], seen = {};
  values.forEach(function (r) {
    var id = sectionName_(r[0]);
    if (!id || seen[id.toUpperCase()]) return;
    seen[id.toUpperCase()] = true;
    var start = clockMinutes_(r[1]);
    var end = clockMinutes_(r[2]);
    if (start !== null && end === null) end = start + SECTION_MINUTES;
    out.push({ id: id, start: start, end: end, starts: String(r[1]).trim(), ends: String(r[2]).trim(),
               room: String(r[3]).trim() });
  });
  if (!out.length) {
    throw new Error('The "Sections" tab lists no sections. Put one per row in column A, like DIS301.');
  }
  cache.put('sections', JSON.stringify(out), ROSTER_CACHE_SECONDS);
  return (sectionsMemo_ = out);
}

/** ['DIS301', 'DIS302', ...] in the Sections tab's order. */
function sectionIds_() {
  return sections_().map(function (s) { return s.id; });
}

function sectionsTab_(ss) {
  var sheet = ss.getSheetByName(SECTIONS_TAB);
  if (sheet) return sheet;
  try {
    sheet = ss.insertSheet(SECTIONS_TAB);
  } catch (e) {
    return ss.getSheetByName(SECTIONS_TAB);     // two people opened the app at once; one of them made it
  }
  sheet.getRange(2, 2, sectionDefaults_().length, 2).setNumberFormat('@');   // times stay as typed
  sheet.getRange(1, 1, 1, SECTIONS_HEADER.length).setValues([SECTIONS_HEADER])
    .setFontWeight('bold').setBackground('#e8edf2');
  sheet.getRange(2, 1, sectionDefaults_().length, SECTIONS_HEADER.length).setValues(sectionDefaults_());
  sheet.getRange('A1').setNote('One row per discussion section, in the order the app shows them. The app shows each ' +
    'section\'s time and room to the TAs; both are optional.\n\nSection: a short name of letters and numbers, like ' +
    'DIS301. The Roster tab\'s Section column uses the same names (or just the number, like 301). A row whose name ' +
    'has other characters is skipped.\n' +
    'Starts / Ends: like 7:45 AM or 1:20 PM. A blank Ends means ' + SECTION_MINUTES + ' minutes after Starts.\n\n' +
    'Changes reach the app within a minute.');
  sheet.setFrozenRows(1);
  sheet.setColumnWidth(1, 80);
  sheet.setColumnWidth(2, 90);
  sheet.setColumnWidth(3, 90);
  sheet.setColumnWidth(4, 180);
  return sheet;
}

/**
 * "7:45 AM", "1:20 pm", "13:20", "7:45:00 AM" -> minutes after midnight; null if it isn't a time.
 * With no AM/PM, 1 to 6 o'clock is read as afternoon, since no discussion meets then at night.
 */
function clockMinutes_(text) {
  var m = String(text).trim().match(/^(\d{1,2})(?::(\d{2}))?(?::\d{2})?\s*(?:([ap])\.?\s*m?\.?)?$/i);
  if (!m) return null;
  var h = Number(m[1]), min = Number(m[2] || 0);
  if (h > 23 || min > 59) return null;
  var ap = (m[3] || '').toLowerCase();
  if (ap && (h < 1 || h > 12)) return null;
  if (ap === 'p' && h < 12) h += 12;
  else if (ap === 'a' && h === 12) h = 0;
  else if (!ap && h >= 1 && h <= 6) h += 12;
  return h * 60 + min;
}

// ---------------------------------------------------------------- Menus and class days

/** Adds the Roster, Attendance and TA access menus to the spreadsheet (visible to editors, e.g. the head TA). */
function onOpen() {
  var ui = SpreadsheetApp.getUi();
  ui.createMenu('Roster')
    .addItem('Update from Canvas…', 'showRosterImport')
    .addToUi();
  ui.createMenu('Attendance')
    .addItem('Flags', 'showFlags')
    .addToUi();
  ui.createMenu('TA access')
    .addItem('Who can open the app', 'showAccess')
    .addItem('Add the TAs from the roster', 'addTasFromRoster')
    .addItem('Blocked sign-ins', 'showAccessLog')
    .addToUi();
}

/** Opens the "Flags" tab: every flag TAs have raised, one row each. */
function showFlags() {
  var ss = SpreadsheetApp.getActive();
  ss.setActiveSheet(flagsTab_(ss));
}

/** Every class day of the semester as tab names ("Wed 9/2" ...), from the COURSE block. */
function classDays_() {
  var out = [];
  for (var t = utcDay_(COURSE.firstDay); t <= utcDay_(COURSE.lastDay); t += 86400000) {
    var d = new Date(t);
    if (COURSE.classDays.indexOf(WEEKDAYS[d.getUTCDay()]) >= 0) {
      out.push(WEEKDAYS[d.getUTCDay()] + ' ' + (d.getUTCMonth() + 1) + '/' + d.getUTCDate());
    }
  }
  return out;
}

// ---------------------------------------------------------------- Flags tab

function flagsTab_(ss) {
  var sheet = ss.getSheetByName(FLAGS_TAB);
  if (sheet) return sheet;
  try {
    sheet = ss.insertSheet(FLAGS_TAB);
  } catch (e) {
    return ss.getSheetByName(FLAGS_TAB);
  }
  sheet.getRange(1, 1, 1, FLAGS_HEADER.length).setValues([FLAGS_HEADER])
    .setFontWeight('bold').setBackground('#e8edf2');
  sheet.getRange(1, 1).setNote('One row per flag a TA has raised in the app: a student not participating, a group ' +
    'arguing, or something else (Other), with the TA\'s note. A group flag names every student in the group. ' +
    'Clearing a flag in the app removes its row; the Change log keeps every change.');
  sheet.setFrozenRows(1);
  sheet.getRange('A:A').setNumberFormat('@');
  sheet.getRange('I:I').setNumberFormat('ddd m/d h:mm am/pm');
  [80, 70, 50, 50, 130, 260, 320, 200, 130].forEach(function (w, i) { sheet.setColumnWidth(i + 1, w); });
  return sheet;
}

/** The Flags tab's rows: [{row, day, section, table, group, flag, student, note, by, when, isGroup}]. */
function flagRows_(sheet) {
  var last = sheet.getLastRow();
  if (last < 2) return [];
  return sheet.getRange(2, 1, last - 1, FLAGS_HEADER.length).getValues().map(function (r, i) {
    var flag = String(r[4]).trim();
    return {
      row: i + 2, day: dayLabel_(r[0]), section: normSection_(r[1]), table: tableValue_(r[2]),
      group: String(r[3]).trim().toUpperCase(), flag: flag, student: String(r[5]).replace(/^'/, '').trim(),
      note: String(r[6]).replace(/^'/, '').trim(), by: String(r[7]).trim(), when: timeValue_(r[8]),
      isGroup: GROUP_FLAGS.indexOf(flag) >= 0
    };
  }).filter(function (f) { return f.day && f.section && f.flag; });
}

/** "Group 4A", or "Table 4" for a table without group letters. */
function groupName_(table, group) {
  return group ? 'Group ' + table + group : 'Table ' + table;
}

function groupKey_(section, table, group) {
  return 'g|' + section + '|' + table + '|' + group;
}

/** For the Change log: "no flag", "Not participating", or "Other: left the room twice". */
function flagText_(flag, note) {
  return !flag ? 'no flag' : flag + (note ? ': ' + note : '');
}

function checkFlag_(v, allowed) {
  var s = String(v === null || v === undefined ? '' : v).trim();
  if (s && allowed.indexOf(s) < 0) throw new Error('Unknown flag: ' + s);
  return s;
}

function cleanNote_(v) {
  return String(v === null || v === undefined ? '' : v).replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ').trim().slice(0, NOTE_MAX);
}

/** "Fri 9/11" from a tab-name string, or from a date (Sheets sometimes turns one into the other). */
function dayLabel_(v) {
  if (v instanceof Date) return WEEKDAYS[v.getDay()] + ' ' + (v.getMonth() + 1) + '/' + v.getDate();
  return String(v).trim();
}

/* ------------------------------------------------------------------ *
 * Roster from Canvas (kit only; build_kit.py puts this into Code.gs)
 *
 * Roster → Update from Canvas reads a Canvas gradebook export just as it downloads and builds or
 * updates the Roster tab from it. It shows what it will change before changing anything.
 * - Students are matched by Canvas ID, so Table, Group, TA and any other columns stay as they are.
 *   Rows typed in by hand (no Canvas ID yet) are matched by name and get their IDs filled in.
 * - New students go in name order within their section, highlighted yellow.
 * - A student who changed sections moves to the new one, highlighted so their table can be checked.
 * - Students who aren't in the file are listed, and removed only if the box is ticked.
 * - A name that changed in Canvas is listed but left alone: each class day's tab keeps the names
 *   it was made with, so renaming here would unlink those days from the student.
 * - Two new students with one name in one section get their login added, e.g. "Lee, Sam (slee4)",
 *   since the app tells students apart by section and name.
 * ------------------------------------------------------------------ */

var ROSTER_NEW_HEADER = ['Section', 'Table', 'Group', 'Student', 'Canvas ID', 'SIS User ID', 'SIS Login ID',
                         'Canvas section'];
var ROSTER_ID_HEADERS = ['Canvas ID', 'SIS User ID', 'SIS Login ID', 'Canvas section'];
var ROSTER_FLAG_COLOR = '#fff2a8';   // new students and section changes
var ROSTER_ONE_BY_ONE = 25;          // more additions than this go in at the bottom in one go, still in order

/** A student's name for matching: spaces evened out, any case. */
function nameKey_(s) { return String(s).replace(/\s+/g, ' ').trim().toLowerCase(); }

/** Opens the "Update the roster from Canvas" window. */
function showRosterImport() {
  SpreadsheetApp.getUi().showModalDialog(
    HtmlService.createHtmlOutput(ROSTER_DIALOG_HTML).setWidth(620).setHeight(580),
    'Update the roster from Canvas');
}

/** What updating the Roster tab from this Canvas export would change. Changes nothing. */
function previewCanvasRoster(csvText) {
  requireEditor_();
  return rosterPlan_(SpreadsheetApp.getActive(), csvText).summary;
}

/** Makes the changes previewCanvasRoster listed. removeGone: also delete the students who aren't in the file. */
function applyCanvasRoster(csvText, removeGone) {
  requireEditor_();
  var ss = SpreadsheetApp.getActive();
  var plan = rosterPlan_(ss, csvText);
  if (plan.summary.noMatch) {
    throw new Error('None of the students in that file are on the Roster tab, so nothing was changed.');
  }
  plan.summary.removed = writeRosterPlan_(ss, plan, removeGone === true);
  CacheService.getScriptCache().removeAll(['roster', 'tas']);
  return plan.summary;
}

/**
 * Throws unless the caller can edit this spreadsheet. The Roster window's functions can also be
 * reached through the web app, where they'd run as the owner, so they check who's asking.
 */
function requireEditor_() {
  var email = normEmail_(currentEmail_());
  if (email && email === normEmail_(ownerEmail_())) return;
  var editors = SpreadsheetApp.getActive().getEditors().map(function (u) { return normEmail_(u.getEmail()); });
  if (email && editors.indexOf(email) >= 0) return;
  throw new Error('Only people who can edit this spreadsheet can change the roster.');
}

/**
 * Lines a Canvas export up with the Roster tab. Returns {summary} for the window, plus what
 * writeRosterPlan_ needs: the tab, its header (with any ID columns it was missing), its rows with
 * their updates applied in memory, and the students to add.
 */
function rosterPlan_(ss, csvText) {
  var file = readCanvasExport_(csvText);
  var sheet = ss.getSheetByName(ROSTER_TAB);
  var values = sheet ? sheet.getDataRange().getValues() : [];
  var hasContent = values.some(function (row) { return row.some(function (v) { return String(v).trim() !== ''; }); });
  var hadHeader = hasContent;
  var header = hadHeader ? values[0].map(function (h) { return String(h).trim(); }) : ROSTER_NEW_HEADER.slice();
  var lower = header.map(function (h) { return h.toLowerCase(); });
  if (lower.indexOf('section') < 0 || lower.indexOf('student') < 0) {
    throw new Error('Row 1 of the Roster tab needs "Section" and "Student" columns. To start a fresh roster ' +
      'instead, rename that tab (say, to "Old roster") and run this again.');
  }
  var addColumns = ROSTER_ID_HEADERS.filter(function (h) { return lower.indexOf(h.toLowerCase()) < 0; });
  header = header.concat(addColumns);
  lower = header.map(function (h) { return h.toLowerCase(); });
  var col = {
    section: lower.indexOf('section'),
    student: lower.indexOf('student'),
    id: lower.indexOf('canvas id'),
    sis: lower.indexOf('sis user id'),
    login: lower.indexOf('sis login id'),
    canvasSection: lower.indexOf('canvas section')
  };
  var width = header.length;
  var text = function (v) { return String(v === null || v === undefined ? '' : v).trim(); };

  var rows = (hadHeader ? values.slice(1) : []).map(function (v, i) {
    var cells = v.slice();
    while (cells.length < width) cells.push('');
    return { at: i, cells: cells, blank: cells.every(function (c) { return text(c) === ''; }) };
  });
  var filled = rows.filter(function (r) { return !r.blank; });

  // Match by Canvas ID, then rows with no ID by name (only when one student in the file has that name).
  var inFile = {};
  file.students.forEach(function (s) { inFile[s.id] = s; });
  var taken = {};
  filled.forEach(function (r) {
    var id = text(r.cells[col.id]);
    if (id && inFile[id] && !taken[id]) { r.match = inFile[id]; taken[id] = true; }
  });
  var byName = Object.create(null);
  file.students.forEach(function (s) {
    if (taken[s.id]) return;
    var k = nameKey_(s.name);
    byName[k] = k in byName ? null : s;
  });
  filled.forEach(function (r) {
    if (r.match || text(r.cells[col.id])) return;
    var s = byName[baseName_(r.cells[col.student])];
    if (s && !taken[s.id]) { r.match = s; taken[s.id] = true; }
  });

  var summary = {
    inFile: file.students.length, skipped: file.skipped, created: !filled.length,
    added: [], moved: [], gone: [], renamed: [], madeUnique: [], sameName: [], outside: [],
    refreshed: 0, unchanged: 0, noMatch: filled.length > 0 && !filled.some(function (r) { return r.match; })
  };

  filled.forEach(function (r) {
    var name = text(r.cells[col.student]);
    if (!r.match) {
      r.gone = true;
      summary.gone.push({ name: name, section: sectionLabel_(r.cells[col.section]) });
      return;
    }
    var s = r.match;
    var from = normSection_(r.cells[col.section]), to = normSection_(s.section);
    if (from !== to) {
      summary.moved.push({ name: name, from: sectionLabel_(r.cells[col.section]), to: to || s.section });
      r.cells[col.section] = to || s.section;
      r.moved = true;
    }
    var renamed = baseName_(name) !== nameKey_(s.name);
    if (renamed) summary.renamed.push({ name: name, canvas: s.name });
    var refreshed = false;
    [[col.id, s.id], [col.sis, s.sis], [col.login, s.login], [col.canvasSection, s.section]].forEach(function (p) {
      if (text(r.cells[p[0]]) !== p[1]) { r.cells[p[0]] = p[1]; refreshed = true; }
    });
    if (refreshed && !r.moved) summary.refreshed++;
    if (!r.moved && !renamed && !refreshed) summary.unchanged++;
  });

  var adds = file.students.filter(function (s) { return !taken[s.id]; }).map(function (s) {
    var cells = header.map(function () { return ''; });
    cells[col.section] = normSection_(s.section) || s.section;
    cells[col.student] = s.name;
    cells[col.id] = s.id;
    cells[col.sis] = s.sis;
    cells[col.login] = s.login;
    cells[col.canvasSection] = s.section;
    return { cells: cells, student: s };
  });

  // Same section, same name: the app couldn't tell them apart, so new ones get their login added.
  var sameKey = function (cells) { return sectionLabel_(cells[col.section]) + '|' + nameKey_(cells[col.student]); };
  var count = {};
  filled.concat(adds).forEach(function (r) { var k = sameKey(r.cells); count[k] = (count[k] || 0) + 1; });
  adds.forEach(function (a) {
    if (count[sameKey(a.cells)] < 2) return;
    var tag = a.student.login.split('@')[0].toLowerCase() || a.student.id;
    a.cells[col.student] = a.student.name + ' (' + tag + ')';
    summary.madeUnique.push({ name: a.cells[col.student], section: sectionLabel_(a.cells[col.section]) });
  });
  var kept = {};
  filled.forEach(function (r) {
    if (r.gone) return;
    var k = sameKey(r.cells);
    if (kept[k]) summary.sameName.push({ name: text(r.cells[col.student]), section: sectionLabel_(r.cells[col.section]) });
    kept[k] = true;
  });

  var key = function (cells) { return rosterSortKey_(cells, col); };
  adds.sort(function (a, b) { return cmpRosterKey_(key(a.cells), key(b.cells)); });
  adds.forEach(function (a) { summary.added.push({ name: a.cells[col.student], section: sectionLabel_(a.cells[col.section]) }); });
  filled.concat(adds).forEach(function (r) {
    if (!r.gone && !normSection_(r.cells[col.section])) {
      summary.outside.push({ name: text(r.cells[col.student]), section: text(r.cells[col.section]) || '(none)' });
    }
  });

  return { summary: summary, sheet: sheet, header: header, hadHeader: hadHeader, addColumns: addColumns,
           col: col, rows: rows, adds: adds };
}

/** Writes a rosterPlan_ to the Roster tab. Returns how many students it removed. */
function writeRosterPlan_(ss, plan, removeGone) {
  var sheet = plan.sheet || rosterTabFor_(ss);
  var col = plan.col, width = plan.header.length;
  var key = function (cells) { return rosterSortKey_(cells, col); };
  var created = plan.summary.created;

  var need = 1 + plan.rows.length + plan.adds.length;   // plus one spare row: deleteRows can't empty the tab
  if (sheet.getMaxRows() < need + 1) sheet.insertRowsAfter(sheet.getMaxRows(), need + 1 - sheet.getMaxRows());
  if (sheet.getMaxColumns() < width) sheet.insertColumnsAfter(sheet.getMaxColumns(), width - sheet.getMaxColumns());
  if (!plan.hadHeader || plan.addColumns.length) {
    sheet.getRange(1, 1, 1, width).setValues([plan.header]);
    sheet.getRange(1, 1, 1, width).setFontWeight('bold');
  }
  if (!plan.hadHeader) sheet.setFrozenRows(1);
  // IDs stay text, so an SIS ID like 0012345 keeps its zeros.
  [col.id, col.sis, col.login, col.canvasSection].forEach(function (c) {
    sheet.getRange(2, c + 1, need - 1, 1).setNumberFormat('@');
  });
  if (plan.rows.length) {
    sheet.getRange(2, 1, plan.rows.length, width).setValues(plan.rows.map(function (r) {
      return r.cells.map(function (v, c) { return c === col.student ? safeText_(v) : v; });
    }));
  }

  // Moved students come out and go back in at their place in the new section.
  var out = plan.rows.filter(function (r) { return r.moved || (r.gone && removeGone); });
  var removed = out.filter(function (r) { return r.gone; }).length;
  for (var i = out.length - 1; i >= 0; ) {
    var end = out[i].at, start = end;
    while (i > 0 && out[i - 1].at === start - 1) { i--; start--; }
    sheet.deleteRows(start + 2, end - start + 1);
    i--;
  }
  var order = plan.rows.filter(function (r) { return out.indexOf(r) < 0; })
    .map(function (r) { return r.blank ? null : key(r.cells); });

  var inserts = plan.adds.concat(plan.rows.filter(function (r) { return r.moved; }))
    .map(function (r) { return { cells: r.cells.map(function (v, c) { return c === col.student ? safeText_(v) : v; }), key: key(r.cells) }; })
    .sort(function (a, b) { return cmpRosterKey_(a.key, b.key); });
  if (created || inserts.length > ROSTER_ONE_BY_ONE) {
    if (inserts.length) {
      var block = sheet.getRange(order.length + 2, 1, inserts.length, width);
      block.setValues(inserts.map(function (x) { return x.cells; }));
      if (!created) block.setBackground(ROSTER_FLAG_COLOR);
    }
  } else {
    inserts.forEach(function (x) {
      var p = 0;
      for (var j = order.length - 1; j >= 0; j--) {
        if (order[j] && cmpRosterKey_(order[j], x.key) <= 0) { p = j + 1; break; }
      }
      if (p < order.length) sheet.insertRowBefore(p + 2);
      sheet.getRange(p + 2, 1, 1, width).setValues([x.cells]).setBackground(ROSTER_FLAG_COLOR).setFontWeight('normal');
      order.splice(p, 0, x.key);
    });
  }
  if (created) sheet.autoResizeColumns(1, width);
  ss.setActiveSheet(sheet);
  return removed;
}

/** The Roster tab, made if it's missing. A new spreadsheet's one empty tab becomes it. */
function rosterTabFor_(ss) {
  var sheets = ss.getSheets();
  if (sheets.length === 1 && sheets[0].getLastRow() === 0) return sheets[0].setName(ROSTER_TAB);
  return ss.insertSheet(ROSTER_TAB);
}

/** [section's place on the Sections tab (unknown sections last), name] for keeping the Roster in order. */
function rosterSortKey_(cells, col) {
  var ids = sectionIds_();
  var i = ids.indexOf(normSection_(cells[col.section]));
  return [i < 0 ? ids.length : i, nameKey_(cells[col.student])];
}

function cmpRosterKey_(a, b) {
  return a[0] - b[0] || a[1].localeCompare(b[1]);
}

/** "DIS301" for a section on the Sections tab, otherwise the cell's own text. */
function sectionLabel_(v) {
  return normSection_(v) || String(v === null || v === undefined ? '' : v).trim() || '(none)';
}

/** A name without a trailing "(...)", e.g. the login added to tell two students apart. */
function baseName_(s) {
  return nameKey_(s).replace(/\s*\([^()]*\)$/, '');
}

/** The students in a Canvas gradebook export: {students: [{name, id, sis, login, section}], skipped: [names]}. */
function readCanvasExport_(csvText) {
  var rows = parseCsv_(String(csvText || '').replace(/^﻿/, ''));
  var head = (rows[0] || []).map(function (h) { return String(h).trim().toLowerCase(); });
  var pick = function (names) {
    for (var i = 0; i < names.length; i++) { if (head.indexOf(names[i]) >= 0) return head.indexOf(names[i]); }
    return -1;
  };
  var col = {
    name: pick(['student']),
    id: pick(['id', 'canvas id']),
    sis: pick(['sis user id']),
    login: pick(['sis login id']),
    section: pick(['canvas section', 'section'])
  };
  if (col.name < 0 || col.id < 0 || col.section < 0) {
    throw new Error('That file doesn\'t look like a Canvas gradebook export: its first row needs Student, ID ' +
      'and Section columns. In Canvas: Grades → Export → Export Entire Gradebook, then pick the file it downloads.');
  }
  var cell = function (row, c) { return c < 0 || row[c] === undefined ? '' : String(row[c]).replace(/\s+/g, ' ').trim(); };
  var students = [], skipped = [], seen = {};
  for (var i = 1; i < rows.length; i++) {
    var id = cell(rows[i], col.id), name = cell(rows[i], col.name);
    if (!/^\d+$/.test(id) || !name || seen[id]) continue;   // "Points Possible" and other rows that aren't students
    if (/^(student, test|test student)$/i.test(name)) { skipped.push(name); continue; }
    seen[id] = true;
    students.push({ name: name, id: id, sis: cell(rows[i], col.sis), login: cell(rows[i], col.login),
                    section: cell(rows[i], col.section) });
  }
  if (!students.length) throw new Error('That file has no students in it.');
  return { students: students, skipped: skipped };
}

/** CSV text -> rows of strings. Handles quoted fields, "" inside quotes, and line breaks inside quotes. */
function parseCsv_(s) {
  var rows = [], row = [], field = '', quoted = false;
  for (var i = 0; i < s.length; i++) {
    var c = s.charAt(i);
    if (quoted) {
      if (c !== '"') field += c;
      else if (s.charAt(i + 1) === '"') { field += '"'; i++; }
      else quoted = false;
    } else if (c === '"') {
      quoted = true;
    } else if (c === ',') {
      row.push(field); field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && s.charAt(i + 1) === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else {
      field += c;
    }
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows;
}

var ROSTER_DIALOG_HTML = `<!doctype html>
<html><head><base target="_top">
<style>
  body { font: 13px/1.45 Arial, Helvetica, sans-serif; color: #202124; margin: 0; padding: 0 4px 8px; }
  p { margin: 0 0 8px; }
  h4 { font-size: 13px; margin: 14px 0 2px; }
  h4 + p { margin-bottom: 4px; }
  ul { margin: 0; padding: 4px 8px 4px 24px; max-height: 112px; overflow: auto; background: #f1f3f4; border-radius: 4px; }
  li { margin: 1px 0; }
  ul + p { margin-top: 6px; }
  .note { color: #5f6368; }
  .error { color: #c5221f; }
  .warn { background: #fef7e0; border-left: 3px solid #f9ab00; padding: 6px 10px; margin: 12px 0 4px; }
  .warn p:last-child { margin: 0; }
  .swatch { background: #fff2a8; padding: 0 4px; border-radius: 2px; }
  label { display: flex; gap: 6px; align-items: flex-start; margin-top: 6px; }
  label input { margin: 2px 0 0; }
  .actions { display: flex; gap: 8px; margin-top: 10px; padding: 8px 0 2px; position: sticky; bottom: 0; background: #fff; }
  button { font: inherit; padding: 6px 16px; border-radius: 4px; border: 1px solid #dadce0; background: #fff;
    color: #1a73e8; cursor: pointer; }
  button.go { background: #1a73e8; border-color: #1a73e8; color: #fff; }
  button:disabled { opacity: .55; cursor: default; }
</style></head>
<body>
<div id="pick">
  <p>In Canvas, choose <b>Grades → Export → Export Entire Gradebook</b>. Then pick the file it downloads, as it is.</p>
  <p><input type="file" id="file" accept=".csv,text/csv"></p>
</div>
<div id="out"><p class="note">Nothing changes until you've seen the changes and clicked <b>Update the roster</b>.</p></div>
<script>
  var csv = null;
  var out = document.getElementById('out');

  function el(tag, cls, kids) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    [].concat(kids || []).forEach(function (k) {
      if (k !== null && k !== undefined) e.appendChild(typeof k === 'string' ? document.createTextNode(k) : k);
    });
    return e;
  }
  function list(items, line) { return el('ul', '', items.map(function (x) { return el('li', '', line(x)); })); }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }
  function show(nodes) { out.replaceChildren.apply(out, nodes.filter(Boolean)); }
  function fail(err) {
    document.getElementById('file').value = '';   // so picking the same file again counts as a change
    show([el('p', 'error', String(err && err.message || err).replace(/^Error: /, '')),
          el('p', 'note', 'Pick the file again to retry.')]);
  }
  function close() { google.script.host.close(); }
  function button(label, cls, onclick) { var b = el('button', cls, label); b.onclick = onclick; return b; }

  document.getElementById('file').addEventListener('change', function (e) {
    var f = e.target.files[0];
    if (!f) return;
    var reader = new FileReader();
    reader.onload = function () {
      csv = reader.result;
      show([el('p', 'note', 'Reading the file…')]);
      google.script.run.withSuccessHandler(function (s) { render(s, false); }).withFailureHandler(fail)
        .previewCanvasRoster(csv);
    };
    reader.onerror = function () { fail('That file couldn\\'t be read.'); };
    reader.readAsText(f);
  });

  function render(s, done) {
    var nodes = [];
    var bySection = function () {
      var n = {};
      s.added.forEach(function (a) { n[a.section] = (n[a.section] || 0) + 1; });
      return Object.keys(n).map(function (k) { return k + ': ' + n[k]; }).join(' · ');
    };
    if (done) {
      nodes.push(el('p', '', [el('b', '', 'Done. The Roster tab is updated.')]));
    } else {
      nodes.push(el('p', '', plural(s.inFile, 'student', 'students') + ' in this file.' +
        (s.skipped.length ? ' (The Test Student is left out.)' : '')));
    }
    if (s.noMatch) {
      nodes.push(el('div', 'warn', [el('p', '', [el('b', '', 'None of these students are on your Roster tab.'),
        ' Is this the right course\\'s gradebook? Nothing was changed.'])]));
      nodes.push(el('div', 'actions', [button('Close', '', close)]));
      return show(nodes);
    }
    var nothing = !s.created && !s.added.length && !s.moved.length && !s.gone.length && !s.refreshed;
    if (nothing) nodes.push(el('p', '', 'The Roster tab already matches this file. There\\'s nothing to change.'));

    if (s.created) {
      nodes.push(el('p', '', (done ? 'All ' + s.added.length + ' are' : 'Your Roster tab is empty, so all ' +
        s.added.length + ' go') + ' on it, by section and then name.'));
      nodes.push(el('p', 'note', bySection()));
    } else if (s.added.length) {
      nodes.push(el('h4', '', 'New students (' + s.added.length + ')'));
      nodes.push(el('p', 'note', ['Added in name order within their section and highlighted ',
        el('span', 'swatch', 'yellow'), '.']));
      nodes.push(list(s.added, function (a) { return a.name + ' · ' + a.section; }));
    }
    if (s.moved.length) {
      nodes.push(el('h4', '', 'Changed sections (' + s.moved.length + ')'));
      nodes.push(el('p', 'note', ['Moved to the new section and highlighted ', el('span', 'swatch', 'yellow'),
        ', so you can check their table and group.']));
      nodes.push(list(s.moved, function (m) { return m.name + ': ' + m.from + ' → ' + m.to; }));
    }
    var removeBox = null;
    if (s.gone.length) {
      nodes.push(el('h4', '', 'On the Roster but not in this file (' + s.gone.length + ')'));
      nodes.push(list(s.gone, function (g) { return g.name + ' · ' + g.section; }));
      if (done) {
        nodes.push(el('p', 'note', s.removed ? 'Removed from the Roster tab.' : 'Left on the Roster tab.'));
      } else {
        removeBox = el('input');
        removeBox.type = 'checkbox';
        nodes.push(el('label', '', [removeBox, el('span', '', 'Remove them from the Roster tab. Their ' +
          'attendance on past days stays on those days\\' tabs.')]));
      }
    }
    if (s.renamed.length) {
      nodes.push(el('h4', '', 'Named differently in Canvas (' + s.renamed.length + ')'));
      nodes.push(el('p', 'note', 'Their Roster names are kept, because past days\\' tabs use them. To change one, ' +
        'edit the Roster tab before anyone marks that student.'));
      nodes.push(list(s.renamed, function (r) { return r.name + ' (Canvas: ' + r.canvas + ')'; }));
    }
    if (s.madeUnique.length) {
      nodes.push(el('h4', '', 'Same name in one section (' + s.madeUnique.length + ')'));
      nodes.push(el('p', 'note', 'Their login is added to the name, so TAs can tell them apart.'));
      nodes.push(list(s.madeUnique, function (m) { return m.name + ' · ' + m.section; }));
    }
    if (s.sameName.length) {
      nodes.push(el('div', 'warn', [el('p', '', 'These students share a name with someone else in their ' +
        'section, and the app can\\'t tell them apart. On the Roster tab, add a middle initial or login to one name.'),
        list(s.sameName, function (m) { return m.name + ' · ' + m.section; })]));
    }
    if (s.outside.length) {
      nodes.push(el('h4', '', 'Not in any of your sections (' + s.outside.length + ')'));
      nodes.push(el('p', 'note', 'They\\'re on the Roster tab, but the app only shows the sections listed on the ' +
        'Sections tab. If one belongs there, add a row for it.'));
      nodes.push(list(s.outside, function (o) { return o.name + ' · ' + o.section; }));
    }
    var counts = [];
    if (s.refreshed) counts.push('Canvas IDs filled in or updated: ' + s.refreshed + '.');
    if (s.unchanged && !nothing) counts.push('Already up to date: ' + s.unchanged + '.');
    if (counts.length) nodes.push(el('p', 'note', counts.join(' ')));

    if (done) {
      if (!nothing) nodes.push(el('p', 'note', 'Open copies of the app pick this up within 5 minutes. ' +
        'Reloading the app shows it right away.'));
      document.getElementById('pick').hidden = true;
      nodes.push(el('div', 'actions', [button('Close', 'go', close)]));
    } else if (nothing) {
      nodes.push(el('div', 'actions', [button('Close', '', close)]));
    } else {
      var go = button('Update the roster', 'go', function () {
        go.disabled = true;
        go.textContent = 'Updating…';
        google.script.run.withSuccessHandler(function (r) { render(r, true); }).withFailureHandler(fail)
          .applyCanvasRoster(csv, !!(removeBox && removeBox.checked));
      });
      nodes.push(el('div', 'actions', [go, button('Cancel', '', close)]));
    }
    show(nodes);
  }
</script>
</body></html>`;

/** Opens the "TA access" tab: the list of people allowed to open the app. */
function showAccess() {
  var ss = SpreadsheetApp.getActive();
  var sheet = accessTab_(ss);
  markPendingAccess_(sheet);
  ss.setActiveSheet(sheet);
}

/**
 * Puts every TA named in the roster on the TA access tab, with the Email column blank
 * for you to fill in. The list is the point: access fails closed, so a TA nobody
 * remembered to add is a TA locked out in the middle of class.
 */
function addTasFromRoster() {
  var ss = SpreadsheetApp.getActive();
  var ui = SpreadsheetApp.getUi();
  var sheet = accessTab_(ss);
  var names = taNamesFromRoster_();
  if (!names.length) {
    ui.alert('No TA names in the Roster tab',
      'This reads the Roster tab\'s "TA" column, or one per class day like "' + COURSE.classDays[0] + ' TA" ' +
      '(and the same for Lead and Support). Add the TAs to the access tab by hand instead.', ui.ButtonSet.OK);
    return;
  }

  var values = sheet.getDataRange().getValues();
  var have = {};
  for (var i = 1; i < values.length; i++) {
    var who = String(values[i][1]).trim().toLowerCase();
    if (who) have[who] = true;
  }
  var add = names.filter(function (n) { return !have[n.toLowerCase()]; });

  if (add.length) {
    sheet.getRange(Math.max(values.length, 1) + 1, 1, add.length, 3).setValues(add.map(function (n) {
      return ['', n, 'Needs their wisc.edu address'];
    }));
  }
  markPendingAccess_(sheet);
  ss.setActiveSheet(sheet);

  ui.alert(add.length ? 'Added ' + add.length + (add.length === 1 ? ' TA' : ' TAs') : 'Nothing to add',
    add.length
      ? 'Fill in the Email column for every yellow row: the address that TA signs in to Google with, ' +
        'normally NetID@wisc.edu. A row with no email lets nobody in.\n\n' +
        'Not sure which address someone uses? Put both in, on two rows. Or let them try the link once: ' +
        'they will be turned away, and the Access log will show the exact address to paste in.'
      : 'Every TA named in the roster is already on this tab.', ui.ButtonSet.OK);
}

/** Every distinct name in the roster's TA columns, alphabetical. */
function taNamesFromRoster_() {
  var sheet = SpreadsheetApp.getActive().getSheetByName(ROSTER_TAB);
  if (!sheet) return [];
  var values = sheet.getDataRange().getValues();
  if (!values.length) return [];
  var header = values[0].map(function (h) { return String(h).trim().toLowerCase(); });
  var wanted = ['ta', 'lead', 'support'];
  COURSE.classDays.forEach(function (d) {
    d = d.toLowerCase();
    wanted.push(d + ' ta', d + ' lead', d + ' support');
  });
  var cols = wanted
    .map(function (h) { return header.indexOf(h); })
    .filter(function (c) { return c >= 0; });
  if (!cols.length) return [];

  var seen = {}, out = [];
  for (var i = 1; i < values.length; i++) {
    for (var j = 0; j < cols.length; j++) {
      var name = String(values[i][cols[j]]).trim();
      var key = name.toLowerCase();
      if (name && !seen[key]) {
        seen[key] = true;
        out.push(name);
      }
    }
  }
  return out.sort(function (a, b) { return a.localeCompare(b); });
}

/** Yellow means this row lets nobody in yet, the same way a yellow day row means nobody has marked that student. */
function markPendingAccess_(sheet) {
  var last = sheet.getLastRow();
  if (last < 2) return;
  var range = sheet.getRange(2, 1, last - 1, 3);
  range.setBackgrounds(range.getValues().map(function (row) {
    var pending = !normEmail_(row[0]) ? '#fff3c4' : null;
    return [pending, pending, pending];
  }));
}

/** Opens the "Access log" tab: everyone who was turned away. */
function showAccessLog() {
  var ss = SpreadsheetApp.getActive();
  ss.setActiveSheet(accessLogTab_(ss));
}

// ---------------------------------------------------------------- helpers

function dayState_(date) {
  var cache = CacheService.getScriptCache();
  var keys = cacheKeys_(date);
  var hit = cachedDay_(cache, keys);
  if (hit) return hit;

  // Rebuild under the lock so a slow read can't overwrite a newer save in the cache.
  var lock = LockService.getScriptLock();
  var locked = lock.tryLock(10000);
  try {
    hit = cachedDay_(cache, keys);
    if (hit) return hit;
    var state = { v: newVersion_(), d: JSON.stringify(readDay_(date)) };
    if (locked) putDay_(cache, keys, state);
    return state;
  } finally {
    if (locked) lock.releaseLock();
  }
}

/** The cached copy of a day as {v, d} (d is the JSON), or null if there isn't a whole one. */
function cachedDay_(cache, keys) {
  var got = cache.getAll(keys);
  if (!got[keys[0]] || !got[keys[1]]) return null;
  try {
    return { v: got[keys[0]], d: unpackDay_(got[keys[1]]) };
  } catch (e) {
    return null;
  }
}

/**
 * Caches a day ({v, d}) for every open copy of the app. The cache holds at most 100 KB a value, and a whole day is
 * every student in every section: about 90 KB of text with 900 students, so it's stored gzipped (about a sixth of
 * that). If it still doesn't fit, nothing is cached and each poll reads the sheet instead: slower, but it works.
 * True if it was cached.
 */
function putDay_(cache, keys, state) {
  try {
    var o = {};
    o[keys[0]] = state.v;
    o[keys[1]] = packDay_(state.d);
    cache.putAll(o, DAY_CACHE_SECONDS);
    return true;
  } catch (e) {
    try { cache.removeAll(keys); } catch (e2) {}
    return false;
  }
}

function packDay_(json) {
  return Utilities.base64Encode(Utilities.gzip(Utilities.newBlob(json, 'application/json')).getBytes());
}

function unpackDay_(packed) {
  return Utilities.ungzip(Utilities.newBlob(Utilities.base64Decode(packed), 'application/x-gzip'))
    .getDataAsString('UTF-8');
}

/** One class day as {m: marks, f: flags}, the way getDay describes them. */
function readDay_(date) {
  var ss = SpreadsheetApp.getActive();
  var out = { m: {}, f: {} };
  var sheet = ss.getSheetByName(tabName_(date));
  if (sheet && sheet.getLastRow() >= 2) {
    sheet.getRange(2, 1, sheet.getLastRow() - 1, DAY_HEADER.length).getValues().forEach(function (r) {
      var section = normSection_(r[0]);
      var name = String(r[3]).trim();
      if (!section || !name) return;
      out.m[section + '|' + name] = markEntry_(r, tableValue_(r[1]), String(r[2]).trim());
    });
  }
  var flags = ss.getSheetByName(FLAGS_TAB);
  if (flags) {
    var label = tabName_(date);
    flagRows_(flags).forEach(function (f) {
      if (f.day !== label) return;
      if (f.isGroup) out.f[groupKey_(f.section, f.table, f.group)] = [f.flag, f.note, f.by, f.when, f.table, f.group, f.student];
      else if (f.student) out.f['s|' + f.section + '|' + f.student] = [f.flag, f.note, f.by, f.when, f.table, f.group];
    });
  }
  return out;
}

/** A day-tab row as the app's entry for that student (see getDay). */
function markEntry_(r, table, group) {
  return [
    attendanceValue_(r[4]), String(r[5] || ''), timeValue_(r[6]), table, group,
    isMark_(r[7], LATE_MARK), timeValue_(r[8]), minuteStep_(r[9]),
    isMark_(r[10], LEFT_MARK), timeValue_(r[11]), minuteStep_(r[12])
  ];
}

/** The tab for one class day, created from the roster the first time it's needed. */
function dayTab_(ss, date) {
  var name = tabName_(date);
  var sheet = ss.getSheetByName(name);
  if (sheet) return sheet;

  var roster = rosterData_();
  var rows = [];
  var blank = DAY_HEADER.slice(4).map(function () { return ''; });
  sectionIds_().forEach(function (s) {
    roster[s].forEach(function (r) { rows.push([s, r[1], r[2], safeText_(r[0])].concat(blank)); });
  });

  try {
    sheet = ss.insertSheet(name, 0);
  } catch (e) {
    // Another request made the tab after this one looked for it (runChanges_ looks before taking the lock).
    sheet = SpreadsheetApp.openById(ss.getId()).getSheetByName(name);
    if (sheet) return sheet;
    throw e;
  }
  sheet.getRange(1, 1, 1, DAY_HEADER.length).setValues([DAY_HEADER])
    .setFontWeight('bold').setBackground('#e8edf2');
  keepTablesText_(sheet, 2, 2, rows.map(function (r) { return r[1]; }));
  if (rows.length) sheet.getRange(2, 1, rows.length, DAY_HEADER.length).setValues(rows);
  sheet.setFrozenRows(1);
  [80, 55, 55, 220, 85, 200, 130, 55, 130, 95, 80, 130, 100].forEach(function (w, i) { sheet.setColumnWidth(i + 1, w); });

  var body = sheet.getMaxRows() - 1;
  sheet.getRange(2, 5, body, 1).setDataValidation(
    SpreadsheetApp.newDataValidation()
      .requireValueInList([HERE, ABSENT], true)
      .setAllowInvalid(true)
      .setHelpText('Here or Absent. A blank means nobody has marked this student yet.')
      .build());
  sheet.getRange(2, 7, body, 1).setNumberFormat('ddd h:mm am/pm');
  sheet.getRange(2, 9, body, 1).setNumberFormat('ddd h:mm am/pm');
  sheet.getRange(2, 12, body, 1).setNumberFormat('ddd h:mm am/pm');
  sheet.getRange(2, 10, body, 1).setNumberFormat('@');
  sheet.getRange(2, 13, body, 1).setNumberFormat('@');
  // Late and Left early are amber and lilac; absent students are gray; students nobody has marked yet are yellow.
  sheet.setConditionalFormatRules([
    timedRule_(sheet, TIMED.late),
    timedRule_(sheet, TIMED.left),
    SpreadsheetApp.newConditionalFormatRule()
      .whenFormulaSatisfied('=$E2="' + ABSENT + '"')
      .setFontColor('#8a8f96')
      .setRanges([sheet.getRange(2, 1, body, DAY_HEADER.length)])
      .build(),
    SpreadsheetApp.newConditionalFormatRule()
      .whenFormulaSatisfied('=AND($D2<>"",$E2="")')
      .setBackground('#fff3c4')
      .setRanges([sheet.getRange(2, 1, body, DAY_HEADER.length)])
      .build()
  ]);
  sheet.getRange(1, 1, sheet.getMaxRows(), DAY_HEADER.length).createFilter();
  return sheet;
}

function logTab_(ss) {
  var sheet = ss.getSheetByName(LOG_TAB);
  if (sheet) return sheet;
  sheet = ss.insertSheet(LOG_TAB);
  sheet.getRange(1, 1, 1, LOG_HEADER.length).setValues([LOG_HEADER])
    .setFontWeight('bold').setBackground('#e8edf2');
  sheet.setFrozenRows(1);
  sheet.getRange('A:A').setNumberFormat('ddd m/d h:mm:ss am/pm');
  sheet.getRange('B:B').setNumberFormat('@');
  return sheet;
}

/** "2026-09-11" -> "Fri 9/11" */
function tabName_(date) {
  var p = date.split('-').map(Number);
  var weekday = new Date(Date.UTC(p[0], p[1] - 1, p[2])).getUTCDay();
  return WEEKDAYS[weekday] + ' ' + p[1] + '/' + p[2];
}

function checkDate_(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date))) throw new Error('Bad date: ' + date);
}

/** What the app may save: Here, Absent, or '' (not marked). */
function parseAttendance_(v) {
  var s = String(v === null || v === undefined ? '' : v).trim();
  if (s === '' || s === HERE || s === ABSENT) return s;
  throw new Error('Attendance is Here, Absent, or blank.');
}

/**
 * An Attendance cell as the app shows it: 'Here', 'Absent', '' (not marked), or other text someone typed in the
 * sheet (kept as is; it counts as marked). A number is a grade from a tab made before this was an attendance app:
 * 0 meant absent, anything else means they were there.
 */
function attendanceValue_(v) {
  if (v === null || v === undefined || v === '') return '';
  if (typeof v === 'number') return v === 0 ? ABSENT : HERE;
  var s = String(v).trim();
  if (/^(here|present|p)$/i.test(s)) return HERE;
  if (/^(absent|a)$/i.test(s)) return ABSENT;
  if (/^\d+(\.\d+)?$/.test(s)) return Number(s) === 0 ? ABSENT : HERE;
  return s;
}

function isMark_(v, mark) {
  return v === true || String(v === null || v === undefined ? '' : v).trim().toLowerCase() === mark.toLowerCase();
}

/**
 * How many minutes, as one of minuteSteps_(), or '' if not recorded. Reads 15, "15", "11–15", "15 min" and "26+".
 * Anything with a + is the last step.
 */
function minuteStep_(v) {
  var s = String(v === null || v === undefined ? '' : v);
  if (s.indexOf('+') >= 0) return minuteSteps_()[minuteSteps_().length - 1];
  var n = parseInt(s.replace(/^.*[-–—]/, ''), 10);
  return minuteSteps_().indexOf(n) >= 0 ? n : '';
}

/** What the Minutes late / Minutes early columns show: "1–5", "6–10", … "21–25" or "26+". */
function minutesCell_(minutes) {
  var i = minuteSteps_().indexOf(minutes);
  if (i < 0) return '';
  if (i === minuteSteps_().length - 1) return minutes + '+';
  var from = i ? minuteSteps_()[i - 1] + 1 : 1;
  return from === minutes ? String(minutes) : from + '–' + minutes;
}

/** For the Change log: "not late", "late", "late 11–15 min", "left early 6–10 min", ... */
function timedText_(kind, on, minutes) {
  return !on ? kind.off : minutes === '' ? kind.on : kind.on + ' ' + minutesCell_(minutes) + ' min';
}

/** A Late or Left early flag as one string, the same way the app writes it: '' (off), 'L' (on, no minutes) or 'L15'. */
function timedKey_(on, minutes) {
  return on ? 'L' + (minutes === '' || minutes === null || minutes === undefined ? '' : minutes) : '';
}

function timeValue_(v) {
  return v instanceof Date ? v.getTime() : 0;
}

function checkSection_(section) {
  if (sectionIds_().indexOf(section) < 0) throw new Error('Unknown section: ' + section);
  return section;
}

function checkStudent_(student) {
  var name = String(student || '').trim().slice(0, 200);
  if (!name) throw new Error('Missing student name.');
  return name;
}

/**
 * A day tab, read for this request: b.days[date] = {sheet, rows, first, index, partial, columnsChecked}, where
 * rows[i] is the tab's row first + i, and index maps "DIS301|Name" to i.
 *
 * A request usually touches a few students in one section. When the cached row numbers (rowNumbers_) cover every
 * student in keys, and those rows still hold those students, only the rows from the first of them to the last are
 * read. Otherwise (the first save after a while, a walk-in, a tab someone sorted or edited) the whole tab is read,
 * and its row numbers are cached for the requests after it. The name check is what makes the cached numbers safe:
 * a row that moved never gets someone else's mark.
 */
function loadDay_(b, date, keys) {
  if (b.days[date]) return b.days[date];
  var sheet = b.tabs && b.tabs[date] || dayTab_(b.ss, date);
  var cache = CacheService.getScriptCache();
  var known = keys.length ? rowNumbers_(cache, date) : null;
  if (known) {
    var at = keys.map(function (k) { return known[k] || 0; });
    var lo = Math.min.apply(null, at), hi = Math.max.apply(null, at);
    if (lo >= 2 && hi - lo < PART_READ_MAX) {
      var part = null, found = {};
      try {
        part = sheet.getRange(lo, 1, hi - lo + 1, DAY_HEADER.length).getValues();
      } catch (e) {}                         // rows deleted since: past the end of the tab
      var same = part && keys.every(function (k, j) {
        var r = part[at[j] - lo];
        found[k] = at[j] - lo;
        return !!r && normSection_(r[0]) + '|' + String(r[3]).trim() === k;
      });
      if (same) {
        return (b.days[date] = { sheet: sheet, rows: part, first: lo, index: found, partial: true, columnsChecked: true });
      }
    }
  }
  var last = sheet.getLastRow();
  var rows = last >= 1 ? sheet.getRange(1, 1, last, DAY_HEADER.length).getValues() : [];
  var header = rows.shift() || [];
  var index = {}, numbers = {};
  rows.forEach(function (r, i) {
    var k = normSection_(r[0]) + '|' + String(r[3]).trim();
    if (k in index) return;
    index[k] = i;
    if (k.indexOf('null|') !== 0) numbers[k] = i + 2;
  });
  if (!String(header[DAY_HEADER.length - 1] || '').trim()) ensureColumns_(sheet, header);
  try {
    cache.put(rowsKey_(date), packDay_(JSON.stringify(numbers)), ROWS_CACHE_SECONDS);
  } catch (e) {}                             // too big to cache: every request reads the whole tab, as before
  return (b.days[date] = { sheet: sheet, rows: rows, first: 2, index: index, partial: false, columnsChecked: true });
}

/** The cached {"DIS301|Name": row number} for a day tab, or null. */
function rowNumbers_(cache, date) {
  try {
    var hit = cache.get(rowsKey_(date));
    return hit ? JSON.parse(unpackDay_(hit)) : null;
  } catch (e) {
    return null;
  }
}

/**
 * The day-tab row for a student: {sheet, row, table, group, values, day}. values is the request's copy of that row
 * (loadDay_), kept up to date by writeCells_, so a request's later changes see its earlier ones. A student who isn't
 * on the tab yet (a walk-in a TA added, e.g. someone who switched sections) gets a new row at the bottom.
 */
function dayRow_(b, date, section, student, p) {
  var key = section + '|' + student;
  var day = b.days[date] || loadDay_(b, date, [key]);
  var i = day.index[key];
  if (i === undefined && day.partial) {
    // Not among the rows read: read the whole tab. (Doesn't happen: a request's students are all read up front.)
    delete b.days[date];
    day = loadDay_(b, date, []);
    i = day.index[key];
  }
  if (i === undefined) {
    var table = tableValue_(p.table);
    var group = String(p.group || '').trim().slice(0, 2).toUpperCase();
    var row = day.first + day.rows.length;
    keepTablesText_(day.sheet, row, 2, [table]);
    day.sheet.getRange(row, 1, 1, 4).setValues([[section, table, group, safeText_(student)]]);
    i = day.index[key] = day.rows.length;
    day.rows.push([section, table, group, student].concat(DAY_HEADER.slice(4).map(function () { return ''; })));
  }
  var values = day.rows[i];
  return { sheet: day.sheet, row: day.first + i, table: tableValue_(values[1]), group: String(values[2]).trim(),
           values: values, day: day };
}

/** Writes cells into a student's row, starting at column col (1 = A), and into the request's copy of that row. */
function writeCells_(at, col, cells) {
  at.sheet.getRange(at.row, col, 1, cells.length).setValues([cells]);
  for (var i = 0; i < cells.length; i++) at.values[col - 1 + i] = cells[i];
}

/** A change for the cached day, made once the request's changes are all written (see updateDayCache_). */
function cacheChange_(b, date, part, key, entry) {
  (b.cache[date] = b.cache[date] || []).push([part, key, entry]);
}

/**
 * The end of a request: its Change log rows and Not saved rows in one write each, one flush, then the cached day.
 * Log rows are [when, date, section, student, before, after, who]; Not saved rows are [when, date, section, student,
 * kept, kept by, not saved, from].
 */
function finishChanges_(b) {
  if (b.log.length) {
    appendRows_(b.logSheet || logTab_(b.ss), b.log.map(function (r) {
      return [r[0], tabName_(r[1]), r[2], safeText_(r[3]), safeText_(r[4]), safeText_(r[5]), safeText_(r[6])];
    }), b.logAt);
  }
  if (b.conflicts.length) {
    appendRows_(conflictTab_(b.ss), b.conflicts.map(function (r) {
      return [r[0], tabName_(r[1]), r[2], safeText_(r[3]), safeText_(r[4]), safeText_(r[5]), safeText_(r[6]),
              safeText_(r[7])];
    }));
  }
  SpreadsheetApp.flush();
  Object.keys(b.cache).forEach(function (date) { updateDayCache_(date, b.cache[date]); });
}

/** Writes rows below the last one; at is that row number when it was read before this request's writes. */
function appendRows_(sheet, rows, at) {
  at = at || sheet.getLastRow() + 1;
  sheet.getRange(at, 2, rows.length, 1).setNumberFormat('@');    // keep "Fri 9/11" as text, not a date
  sheet.getRange(at, 1, rows.length, rows[0].length).setValues(rows);
}

/**
 * True when a save would land on a mark it didn't know about: the cell holds something other than what the
 * app expected (p.was) and other than what's being saved, and someone else put it there. A request with no
 * list may fill an empty cell or change its own TA's mark, but not someone else's.
 */
function beatenTo_(current, value, was, lastBy, who) {
  if (sameMark_(current, value)) return false;
  var expected = Array.isArray(was) ? was.slice(0, 20) : [''];
  for (var i = 0; i < expected.length; i++) {
    if (sameMark_(current, attendanceValue_(expected[i]))) return false;
  }
  return !lastBy || normEmail_(lastBy) !== normEmail_(who);
}

function sameMark_(a, b) {
  return String(a === null || a === undefined ? '' : a).trim().toLowerCase() ===
    String(b === null || b === undefined ? '' : b).trim().toLowerCase();
}

/** Saves that arrived after someone else's change and so weren't written: kept on their own tab, for checking. */
function conflictTab_(ss) {
  var sheet = ss.getSheetByName(CONFLICT_TAB);
  if (sheet) return sheet;
  sheet = ss.insertSheet(CONFLICT_TAB);
  sheet.getRange(1, 1, 1, CONFLICT_HEADER.length).setValues([CONFLICT_HEADER])
    .setFontWeight('bold').setBackground('#e8edf2');
  sheet.setFrozenRows(1);
  sheet.getRange('A:A').setNumberFormat('ddd m/d h:mm:ss am/pm');
  sheet.getRange('B:B').setNumberFormat('@');
  sheet.setColumnWidth(4, 200);
  sheet.setColumnWidth(6, 200);
  sheet.setColumnWidth(8, 200);
  return sheet;
}

/** A TA's name from the TA access tab's Who column, for "Lee marked Absent first"; else the start of the email. */
function taName_(email) {
  var e = normEmail_(email);
  if (!e) return '';
  var sheet = SpreadsheetApp.getActive().getSheetByName(ACCESS_TAB);
  if (sheet && sheet.getLastRow() > 1) {
    var rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, 2).getValues();
    for (var i = 0; i < rows.length; i++) {
      if (normEmail_(rows[i][0]) === e && String(rows[i][1]).trim()) return String(rows[i][1]).trim();
    }
  }
  return e.indexOf('@') > 0 ? e.slice(0, e.indexOf('@')) : String(email).trim();
}

/**
 * Keeps the cached day current so every open copy of the app sees a change on its next poll.
 * changes = [[part, key, entry], ...]: part is 'm' (marks) or 'f' (flags); a null entry removes the key.
 * Call it with the lock held. Anything that goes wrong just drops the cached copy, so the next poll reads the sheet.
 */
function updateDayCache_(date, changes) {
  var cache = CacheService.getScriptCache();
  var keys = cacheKeys_(date);
  var hit = cachedDay_(cache, keys);
  if (hit) {
    try {
      var day = JSON.parse(hit.d);
      changes.forEach(function (c) {
        day[c[0]] = day[c[0]] || {};
        if (c[2]) day[c[0]][c[1]] = c[2];
        else delete day[c[0]][c[1]];
      });
      if (putDay_(cache, keys, { v: newVersion_(), d: JSON.stringify(day) })) return;
    } catch (e) {}
  }
  cache.removeAll(keys);
}

/** A day tab made with fewer columns (before Left early existed) gets the missing headings the first time it's needed. */
function ensureColumns_(sheet, have) {
  have = have || sheet.getRange(1, 1, 1, DAY_HEADER.length).getValues()[0];
  while (have.length < DAY_HEADER.length) have.push('');
  if (String(have[DAY_HEADER.length - 1]).trim()) return;
  sheet.getRange(1, 1, 1, DAY_HEADER.length).setValues([have.map(function (h, i) {
    return String(h).trim() || DAY_HEADER[i];
  })]).setFontWeight('bold').setBackground('#e8edf2');
  var body = sheet.getMaxRows() - 1;
  [9, 12].forEach(function (c) { sheet.getRange(2, c, body, 1).setNumberFormat('ddd h:mm am/pm'); });
  var rules = sheet.getConditionalFormatRules();
  if (!String(have[7]).trim()) rules.unshift(timedRule_(sheet, TIMED.late));
  rules.unshift(timedRule_(sheet, TIMED.left));
  sheet.setConditionalFormatRules(rules);
}

function timedRule_(sheet, kind) {
  return SpreadsheetApp.newConditionalFormatRule()
    .whenTextEqualTo(kind.mark)
    .setBackground(kind === TIMED.late ? '#ffd8a8' : '#e3d4f5')
    .setRanges([sheet.getRange(2, kind.col, sheet.getMaxRows() - 1, 1)])
    .build();
}

function tableValue_(v) {
  var s = String(v === null || v === undefined ? '' : v).trim();
  if (s === '') return '';
  var n = Number(s);
  return isFinite(n) ? n : s;
}

/** Table order: numbered tables first, by number, then named ones (20a, 20b, 21a, …). Index.html's cmpTable matches. */
function cmpTable_(a, b) {
  var fa = typeof a === 'number', fb = typeof b === 'number';
  if (fa && fb) return a - b;
  if (fa !== fb) return fa ? -1 : 1;
  return String(a).localeCompare(String(b));
}

/**
 * Named tables ("20a") go in as plain text, so the Sheet can't read one as a time or a date. Numbered tables stay
 * numbers. tables[i] is the table in row firstRow + i of column col; call this before writing the values.
 */
function keepTablesText_(sheet, firstRow, col, tables) {
  var cells = [];
  tables.forEach(function (t, i) {
    if (typeof t === 'string' && t !== '') cells.push(sheet.getRange(firstRow + i, col).getA1Notation());
  });
  if (cells.length) sheet.getRangeList(cells).setNumberFormat('@');
}

/**
 * One of the Sections tab's sections, or null. Reads "DIS301", "dis301", a bare "301" (or 301), and Canvas's own
 * section text ("E M A 303:DIS301 and E M A 303:LEC001"), so a Canvas export's Section column works as is.
 */
function normSection_(v) {
  var s = String(v === null || v === undefined ? '' : v).trim().toUpperCase();
  if (!s) return null;
  var ids = sectionIds_();
  var i, upper = ids.map(function (x) { return String(x).toUpperCase(); });
  i = upper.indexOf(s);
  if (i >= 0) return ids[i];
  var words = s.split(/[^A-Z0-9]+/);
  for (var w = 0; w < words.length; w++) {
    i = upper.indexOf(words[w]);
    if (i >= 0) return ids[i];
  }
  if (/^\d+$/.test(s)) {
    var hits = ids.filter(function (x) { var m = String(x).match(/(\d+)$/); return m && Number(m[1]) === Number(s); });
    if (hits.length === 1) return hits[0];
  }
  return null;
}

/** Text starting with = + - @ would be read as a formula; store it as plain text. */
function safeText_(s) {
  s = String(s);
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}

function currentEmail_() {
  try {
    return Session.getActiveUser().getEmail() || '';
  } catch (e) {
    return '';
  }
}

/* ------------------------------------------------------------------ *
 * Who can open the app
 *
 * The web app is deployed to the whole campus ("Anyone within
 * University of Wisconsin-Madison"), because that is what makes Google
 * offer a TA an account picker instead of a dead end. But campus is
 * about a hundred thousand accounts, including every student in this
 * course, so the domain check is not the access control: the "TA access"
 * tab is. Only the addresses listed there get past doGet, and every
 * function the app calls checks again, so a blocked person can't reach
 * the data by calling the server directly either.
 *
 * It fails closed. An empty tab locks everyone out except the owner,
 * which is the safe direction to fail on student records.
 * ------------------------------------------------------------------ */

/** Throws unless the person calling is on the TA access tab. Every entry point starts here. */
function requireTa_() {
  var email = normEmail_(currentEmail_());
  if (email && allowedEmails_()[email]) return email;
  logDenied_(email);
  throw new Error(email
    ? 'This app is for ' + COURSE.name + ' TAs, and ' + email + ' is not on the list. ' +
      'Ask the instructor to add you to the "TA access" tab.'
    : 'Sign in with your UW-Madison account (NetID@wisc.edu) to use this app.');
}

/** {email: true} from the TA access tab, plus whoever owns the script. */
function allowedEmails_() {
  var cache = CacheService.getScriptCache();
  var hit = cache.get('access');
  if (hit) return JSON.parse(hit);

  var ss = SpreadsheetApp.getActive();
  var sheet = ss.getSheetByName(ACCESS_TAB) || accessTab_(ss);
  var values = sheet.getDataRange().getValues();
  var out = {};
  var owner = normEmail_(ownerEmail_());
  if (owner) out[owner] = true;                 // the owner can never lock themselves out
  for (var i = 1; i < values.length; i++) {
    var email = normEmail_(values[i][0]);
    if (email) out[email] = true;
  }
  cache.put('access', JSON.stringify(out), ACCESS_CACHE_SECONDS);
  return out;
}

function normEmail_(v) {
  return String(v == null ? '' : v).trim().toLowerCase();
}

/** The account the script runs as: the person who set it up. */
function ownerEmail_() {
  try {
    return Session.getEffectiveUser().getEmail() || '';
  } catch (e) {
    return '';
  }
}

function accessTab_(ss) {
  var sheet = ss.getSheetByName(ACCESS_TAB);
  if (sheet) return sheet;
  try {
    sheet = ss.insertSheet(ACCESS_TAB);
  } catch (e) {
    return ss.getSheetByName(ACCESS_TAB);       // two people opened the app at once; one of them made it
  }
  sheet.getRange(1, 1, 1, ACCESS_HEADER.length).setValues([ACCESS_HEADER])
    .setFontWeight('bold').setBackground('#e8edf2');
  sheet.setFrozenRows(1);
  sheet.getRange(1, 1).setNote('One UW email per row: these are the only people who can open the attendance app. ' +
    'Everyone else gets a "this app is for ' + COURSE.name + ' TAs" page, even with the link and a wisc.edu account. ' +
    'Add or remove a row and it takes effect within a minute. ' +
    'Use the address the TA signs in to Google with, normally NetID@wisc.edu.');
  var owner = ownerEmail_();
  if (owner) sheet.getRange(2, 1, 1, 2).setValues([[owner, 'Course instructor (set up the app)']]);
  [260, 220, 320].forEach(function (w, i) { sheet.setColumnWidth(i + 1, w); });
  return sheet;
}

function accessLogTab_(ss) {
  var sheet = ss.getSheetByName(ACCESS_LOG_TAB);
  if (sheet) return sheet;
  try {
    sheet = ss.insertSheet(ACCESS_LOG_TAB);
  } catch (e) {
    return ss.getSheetByName(ACCESS_LOG_TAB);
  }
  sheet.getRange(1, 1, 1, ACCESS_LOG_HEADER.length).setValues([ACCESS_LOG_HEADER])
    .setFontWeight('bold').setBackground('#e8edf2');
  sheet.setFrozenRows(1);
  sheet.getRange(1, 1).setNote('Every time someone who is not on the TA access tab tries to open the app. ' +
    'A TA you forgot to add shows up here once, and so does a link that has wandered somewhere it should not be. ' +
    'Successful opens are not logged: this tab is meant to stay short enough to read.');
  sheet.getRange('A:A').setNumberFormat('ddd m/d h:mm:ss am/pm');
  [170, 260, 320].forEach(function (w, i) { sheet.setColumnWidth(i + 1, w); });
  return sheet;
}

/**
 * Note a blocked attempt on the Access log tab. The same person is logged at most
 * once every DENY_QUIET_SECONDS, so a phone retrying in a loop can't fill the tab.
 */
function logDenied_(email) {
  try {
    var cache = CacheService.getScriptCache();
    var key = 'deny:' + (email || 'anon');
    if (cache.get(key)) return;
    cache.put(key, '1', DENY_QUIET_SECONDS);
    accessLogTab_(SpreadsheetApp.getActive())
      .appendRow([new Date(), email || '(not signed in)',
        email ? 'Blocked: not on the TA access tab' : 'Blocked: not signed in to a UW account']);
  } catch (e) {
    // Logging must never be the thing that breaks the app.
  }
}

/** What someone who isn't a TA sees instead of the roster. Shows no student data. */
function denyPage_(email) {
  var who = email
    ? 'This browser is signed in to <b>' + escapeHtml_(email) + '</b>, which isn\'t on the list.'
    : 'This browser isn\'t signed in to a UW-Madison account.';
  var html =
    '<style>' +
    'body{font:16px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif;' +
    'margin:0;padding:40px 20px;color:#1f2933;background:#f4f6f8}' +
    'main{max-width:31em;margin:0 auto;background:#fff;border-radius:10px;padding:26px 24px;' +
    'box-shadow:0 1px 3px rgba(0,0,0,.14)}' +
    'h1{font-size:19px;margin:0 0 14px}p{margin:0 0 12px}' +
    'ul{margin:0 0 4px 0;padding:0 0 0 20px}li{margin:0 0 10px}' +
    '.q{color:#5c6b7a;font-size:14px;margin-top:20px;border-top:1px solid #e3e8ee;padding-top:14px}' +
    '</style>' +
    '<main>' +
    '<h1>This app is for ' + escapeHtml_(COURSE.name) + ' TAs</h1>' +
    '<p>' + who + '</p>' +
    '<ul>' +
    '<li><b>Not your NetID account?</b> In this same browser, go to <b>google.com</b>, tap your picture, tap ' +
    '<b>Add another account</b> and sign in as NetID@wisc.edu. Then open this link again. If you still see this page, ' +
    'tap <b>Sign out of all accounts</b> there and sign in with only your NetID.</li>' +
    '<li><b>Already on your NetID account?</b> Ask the instructor to add you to the ' +
    '<b>TA access</b> tab of the attendance spreadsheet. It takes about ten seconds.</li>' +
    '</ul>' +
    '<p class="q">No student information is on this page.</p>' +
    '</main>';
  return HtmlService.createHtmlOutput(html)
    .setTitle(COURSE.name + ' Attendance')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

function escapeHtml_(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// A day's version and its gzipped data. (Before 12/21/2026 the data went uncompressed under 'v:' and 'd:'.)
function cacheKeys_(date) { return ['dv:' + date, 'dz:' + date]; }

/** Where the row numbers of a day tab's students are cached (loadDay_). */
function rowsKey_(date) { return 'dr:' + date; }

function newVersion_() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}
