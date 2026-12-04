# Owner fields

The Owner's word wins. A Step never changes a title, description, priority, order or label that an Owner last set.

## Who last set a field

A field is Owner-set when the last change to it was made by anyone other than the Thin Factory itself. The Tracker Provider docs say how to read an Issue's history and how to tell the Thin Factory's own changes apart. A field set when the Issue was created counts as set by whoever created the Issue.

When the history can't tell who last set a field, treat it as Owner-set.

## What to do instead

When you would change an Owner-set field, leave it as it is and post a Triage suggestion Report (`kits/shared/reports.md`) with the text or value you suggest and why.

You may always fill a field that is empty.

## The Owner's moves

- An Issue the Owner moved to Todo by hand counts as a Ready Issue, whatever the Ready bar says (`kits/shared/ready-bar.md`).
- `owner-held` holds an Issue. Only the Owner adds or removes it.
- Only the Owner promotes an Idea to Backlog.
