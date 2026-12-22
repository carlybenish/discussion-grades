# Discussion Grades

A live attendance app for discussion sections. TAs mark who's here on their phones, note anyone who came late or
left early, and flag a student who isn't participating or a group that's arguing. Every mark lands in a Google Sheet
as it's made. It runs in your own UW Google account: no server, nothing to pay for, and the records stay with you.

**Want TAs to enter grades instead?** The earlier grading version (0–10 grades, late steps, and a Canvas import file)
is still available: [Grading version](https://github.com/carlybenish/discussion-grades/releases/tag/grading-version).
Download its zip there and follow the setup guide inside.

## What's here

| File | What it is |
|---|---|
| **Setup guide.pdf** | Start here. Setup takes about half an hour, and starting mid-semester is fine. |
| **Code.gs**, **Index.html** | The app. You paste these into Google Apps Script and never edit them. |
| **Settings.gs** | Your course's settings: name, sections (with times and rooms), class days, the Late and Left early minutes. You paste it once, then edit it. |
| **Example roster.csv** | Made-up students, showing what the Roster tab looks like once it's filled in. |

To get a file onto your computer, click it, then click the download button (↓) at the top right of the file.

## Updating

When **What's changed** below lists something new:

1. Open **Code.gs** on this page. Click the **Copy raw file** button (two overlapping squares, top right of the
   file), then paste it over everything in your Apps Script project's `Code.gs`.
2. Do the same with **Index.html**, pasting over your `Index` file.
3. Leave your `Settings` file alone, unless the change says otherwise. Updates never replace it.
4. Save, then **Deploy → Manage deployments**, click the pencil ✏️, set **Version** to *New version*, and click
   **Deploy**. The TA link stays the same.
5. Reload the spreadsheet, so its menus pick up the change.

To change a setting later, edit `Settings` in Apps Script, save, and deploy a new version the same way.

If you have a GitHub account, **Watch** this page (top right) to get an email when it changes.

### One-time step if you set up before October 23, 2026

Your settings used to be at the top of Code.gs. Move them before you paste the new Code.gs:

1. In your current `Code.gs`, copy the **YOUR COURSE** block (from `var COURSE = {` to `};`) into a note.
2. In Apps Script, click **+** next to Files, choose **Script**, and name it `Settings`.
3. Paste **Settings.gs** from this page into it, then put your own values from step 1 back in.
4. Then update Code.gs and Index.html as above.

## What's changed

**December 21, 2026**

- **Ready for big classes and many TAs marking at once.** Each phone now sends everything it has waiting in one
  request (a group's **All here** is one request, not one per student), and the spreadsheet takes each request in one
  turn. Before, with 15 or more people marking at the start of class, saves queued up and phones showed the red
  "not saved yet" banner for a minute or two. Nothing was ever lost: unsaved marks stay on the phone and retry.
- **Saves take less than half as long.** A save now reads only its own students' rows of the day's tab, not the
  whole tab, and checks each row by name first, so a tab someone sorted or edited by hand still gets every mark on the
  right student. It also writes to the spreadsheet in one trip instead of two or three. Timed on Google with 922
  students, a save holds up everyone else for about 0.4 s instead of 1 s, which is what keeps the start-of-class queue
  from building up.
- **Courses over about 1,000 students.** The app keeps a shared copy of each class day for every open phone, and
  Google caps that copy at 100 KB. Past about 1,000 students in one day, a full day went over the cap and the app
  couldn't open that day ("Loading…" with every button grayed out). The copy is now stored compressed, with room for
  several times that. Update Code.gs and Index.html as above.
- **Better directions for a TA who can't get in.** The "This app is for … TAs" page used to suggest a private window.
  Closing one throws away marks that haven't saved yet, so the page now says to add the NetID account in the same
  browser. The setup guide's troubleshooting table also covers "Sorry, unable to open the file at this time", which a
  phone can show when no UW account is signed in.

**December 18, 2026**

- **Past days keep their own seating.** After you move students to new tables, the app drew every earlier day in the
  new seating too, so a past day showed people at tables they hadn't sat at yet, and a past group flag sat over
  whoever is in that group now. Now a day that's over shows each student at the table and group they had that day
  (as that day's tab saved it), and a group flag raised or edited later names the students who were in the group
  then. Each student's own marks were always kept under their name; nothing in your spreadsheet needs fixing. Update
  Code.gs and Index.html as above.
- **Tables can have names, like 20a.** In a room whose tables are labeled 20a, 20b, 21a and so on, the TA who covers
  them now shows on those tables and in the line of TAs at the top ("Tables 20a–22a"; tapping it jumps there), and the
  **Student not on this list** form offers them (it listed numbered tables only). The spreadsheet keeps those names as
  plain text, so Google can't read one as a time. Numbered tables work as before. Update Code.gs and Index.html as above.

**December 15, 2026**

- **The app takes attendance now, not grades.** TAs mark each student **Here** or **Absent**: **All here** marks a
  whole group (or table), then Absent for anyone missing. **Late** and **Left early** take how many minutes. **Flags**:
  a student *not participating*, a group *arguing*, or *Other*, each with an optional note, listed on a new **Flags**
  tab. The All page counts unmarked students, absences and flags. Grades, the Canvas menu and the Canvas assignments
  tab are gone.
- **Still grading in the app? Don't update.** Your app keeps working as it is. The grading version, with its own
  setup guide, is under [Releases](https://github.com/carlybenish/discussion-grades/releases/tag/grading-version).
- **Switching a grading app to attendance:** update as above. Your `Settings` file works as it is: the Late button
  keeps the minutes from your `lateSteps`, and the grade settings are ignored. To change the minutes, add a line like
  `minuteSteps: [5, 10, 15, 20, 25, 26],` to the COURSE block. Past days' tabs keep their grades; the app shows a
  grade there as Here and a 0 as Absent. The old Canvas tabs stay in the spreadsheet, untouched; delete them when
  you're done with them.

**December 9, 2026**

- **Sections tab.** Your sections now live on a **Sections** tab in the spreadsheet, one row each with its start
  time, end time and room. TAs see the time and room under each section and on the All page. Add, remove or change
  a section there and the app follows within a minute; the section buttons wrap onto a second row when there are
  more than fit. If you set up before today, the tab appears the first time someone opens the app after you update,
  filled in from your `sections` setting: type the times and rooms in there. Your `Settings` file doesn't need to
  change.
- **Assignments worth a different number of points in Canvas.** The Canvas assignments tab has a **Points in
  Canvas** column (F). If an assignment is worth, say, 8 points in Canvas, put 8 beside it: TAs still grade 0–10, and
  the Canvas import scales each grade to fit (10 → 8, 9 → 7.2). A tab made before today has no heading on column F,
  but the column works the same.
- **No more overwritten grades.** A save that arrives after another TA changed the same student (say, from a phone
  that lost its connection and caught up later) no longer replaces their grade. The TA sees a message, and the save
  that wasn't made goes on a **Not saved** tab, so you can check it.

**October 23, 2026**

- **Settings have their own file**, Settings.gs, so updates never overwrite them. If you set up before today, do
  the one-time step above.
- **Roster → Update from Canvas.** Pick a Canvas gradebook export, just as it downloads, and it builds or updates
  the Roster tab. It shows what it will change first. New students and section changes are highlighted, your
  Table, Group and TA columns stay as they are, and students who dropped are removed only if you say so.
- **Names.** Names up to 200 characters are kept whole (it was 80). When two students share a name, each grade now
  goes to the right student in Canvas, matched by section; if the app can't tell them apart, the grade goes to the
  Enter by hand tab instead of to the wrong student.
- **Late button.** The picker now fits six ranges on a phone. New setups start with one point off per 5 minutes
  (1–5 min → 9, 6–10 → 8, … 26+ → 4). If you already have `lateSteps` in your settings, yours stay.
- **Absent button** next to Late: one tap gives a 0, and tapping it again clears the 0.
