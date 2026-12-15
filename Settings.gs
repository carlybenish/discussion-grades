/**
 * Settings for the live discussion attendance app.
 *
 * This is the one file you edit. Updates to the app replace Code.gs and Index.html,
 * never this file, so your settings stay as you set them.
 */

// ===================================================================== YOUR COURSE
// Set these before you deploy. After changing them on a live app: save, then
// Deploy → Manage deployments → ✏️ → Version: New version → Deploy. The TA link stays the same.
var COURSE = {
  name: 'Course 101',                                   // shown at the top of the app, e.g. 'EMA 303'
  // Your discussion sections, in the order the app should show them: [name, starts, ends, room].
  // TAs see the time and room under each section; use '' for any you'd rather leave out.
  // This list fills in the spreadsheet's "Sections" tab the first time the app runs.
  // After that, add, remove or change sections on that tab; editing this list does nothing.
  sections: [
    ['DIS301', '9:55 AM', '10:45 AM', 'Room 101'],
    ['DIS302', '11:00 AM', '11:50 AM', 'Room 101'],
    ['DIS303', '1:20 PM', '2:10 PM', 'Room 204'],
    ['DIS304', '2:25 PM', '3:15 PM', 'Room 204']
  ],
  classDays: ['Wed', 'Fri'],                            // the weekdays they meet: 'Mon' 'Tue' 'Wed' 'Thu' 'Fri'
  firstDay: '2027-01-20',                               // the first class day of the semester (year-month-day)
  lastDay: '2027-04-30',                                // the last class day
  // The Late and Left early buttons' choices, in minutes: 1–5, 6–10, ... 21–25,
  // and the last step means that many or more (26+).
  minuteSteps: [5, 10, 15, 20, 25, 26]
};
// ==================================================================================
