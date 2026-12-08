# GitHub Issues usage

How to reach GitHub Issues and the GitHub Project from a Step run. `providers/tracker/github/mapping.md` says what the Thin Factory's terms are there.

## Calls

Use `gh api graphql` and `gh issue`. Both authenticate with `GH_TOKEN`, your Step identity's token. Never use `gh project`: it asks for scopes a fine-grained token doesn't have.

`<org>` and `<n>` below are the two parts of `tracker.project`, and `<owner>/<repo>` is the Issues repository (`providers/tracker/github/mapping.md`).

```bash
gh api graphql -F number=7 -f org=acme -f query='
  query($org: String!, $number: Int!) {
    organization(login: $org) { projectV2(number: $number) { id title } }
  }'
```

A GraphQL answer can hold `errors` next to `data`. Treat an `errors` entry as a failed call, except one of type `NOT_FOUND` for an Issue you looked up: that Issue doesn't exist.

## Reads

- **The Thin Factory's own login**: `gh api user --jq .login`.
- **The organization's Projects**: `organization(login: "<org>") { projectsV2(first: 100) { nodes { number title url closed } } }`.
- **The Project, its fields and their options**: `organization(login: "<org>") { projectV2(number: <n>) { id fields(first: 50) { nodes { ... on ProjectV2SingleSelectField { id name options { id name color description } } } } workflows(first: 20) { nodes { name enabled } } } }`.
- **The Project's items in order**: `projectV2(number: <n>) { items(first: 100, after: <cursor>, orderBy: { field: POSITION, direction: ASC }) { nodes { id status: fieldValueByName(name: "Status") { ... on ProjectV2ItemFieldSingleSelectValue { name optionId creator { login } } } priority: fieldValueByName(name: "Priority") { ... on ProjectV2ItemFieldSingleSelectValue { name optionId creator { login } } } content { __typename ... on Issue { id number title body state stateReason createdAt author { login } repository { nameWithOwner } labels(first: 100) { nodes { name } } } } } pageInfo { hasNextPage endCursor } } }`. Follow `pageInfo` until the last page, and keep only the Issues of the Issues repository.
- **One Issue**: `repository(owner: "<owner>", name: "<repo>") { issue(number: 42) { id number title body state stateReason author { login } labels(first: 100) { nodes { name } } parent { number repository { nameWithOwner } } subIssues(first: 50) { nodes { number state } } blockedBy(first: 50) { nodes { number state repository { nameWithOwner } } } projectItems(first: 20, includeArchived: false) { nodes { id project { number owner { ... on Organization { login } } } fieldValueByName(name: "Status") { ... on ProjectV2ItemFieldSingleSelectValue { name } } } } } }`. Its item on the Project is the one whose `project` is `tracker.project`.
- **Status history**: `issue(number: 42) { timelineItems(first: 100, itemTypes: [PROJECT_V2_ITEM_STATUS_CHANGED_EVENT]) { nodes { ... on ProjectV2ItemStatusChangedEvent { createdAt actor { login } previousStatus status wasAutomated project { number owner { ... on Organization { login } } } } } } }`. Keep the entries whose `project` is `tracker.project`. Add `since: "<ISO time>"` to read only the entries since then.
- **Who changed labels or the title**: `issue(number: 42) { timelineItems(first: 100, itemTypes: [LABELED_EVENT, UNLABELED_EVENT, RENAMED_TITLE_EVENT]) { nodes { __typename ... on LabeledEvent { createdAt actor { login } label { name } } ... on UnlabeledEvent { createdAt actor { login } label { name } } ... on RenamedTitleEvent { createdAt actor { login } previousTitle currentTitle } } } }`. Who changed the description: `userContentEdits(first: 20) { nodes { editedAt editor { login } } }` on the Issue.
- **Comments**: `gh issue view 42 --repo <owner>/<repo> --comments --json comments`.

## Writes

- **Set the Status or the Priority**: `updateProjectV2ItemFieldValue(input: { projectId: "<project id>", itemId: "<item id>", fieldId: "<field id>", value: { singleSelectOptionId: "<option id>" } })`. Clear the Priority with `clearProjectV2ItemFieldValue(input: { projectId, itemId, fieldId })`.
- **Close or reopen after a Status move**, as `providers/tracker/github/mapping.md` says under Open and closed: into Done, `gh issue close 42 --repo <owner>/<repo> --reason completed`; into Canceled, `gh issue close 42 --repo <owner>/<repo> --reason "not planned"`; out of either, `gh issue reopen 42 --repo <owner>/<repo>`. Set the Status first.
- **Move an item in the order**: `updateProjectV2ItemPosition(input: { projectId, itemId, afterId: "<item id it follows>" })`. Leave out `afterId` to move it to the top.
- **Create an Issue**: `gh issue create --repo <owner>/<repo> --title "<title>" --body-file <file> --label <label>` prints its URL. Read its `id`, add it to the Project with `addProjectV2ItemById(input: { projectId, contentId: "<issue id>" })`, which answers the new item's `id`, then set its Status and Priority.
- **Create a Sub-Issue**: create the Issue, then `addSubIssue(input: { issueId: "<parent id>", subIssueId: "<child id>" })`.
- **Add a Blocker**: `addBlockedBy(input: { issueId: "<blocked id>", blockingIssueId: "<Blocker id>" })`.
- **Labels**: `gh issue edit 42 --repo <owner>/<repo> --add-label <name>` or `--remove-label <name>`. Create a label with `gh label create <name> --repo <owner>/<repo>`.
- **Post a Report or Status Line**: `gh issue comment 42 --repo <owner>/<repo> --body-file <file>`.

## Project setup

Install and Doctor change the Project's fields with the Owner's `gh` login, which needs the `project` scope (`gh auth refresh --scopes project`).

- **Set a single-select field's options**: `updateProjectV2Field(input: { fieldId: "<field id>", singleSelectOptions: [{ id, name, color, description }, …] })`. The list replaces every option. Send every option the field keeps, each existing one with its `id`, in the order you want: an option sent without its `id` is a new option, and every item that had the old one loses its value.
- **Create the `Priority` field**: `createProjectV2Field(input: { projectId, dataType: SINGLE_SELECT, name: "Priority", singleSelectOptions: [{ name, color, description }, …] })`.
- **The Project's workflows**: their `name` and `enabled` (Reads). GitHub doesn't say which Status a workflow sets; the Owner sees it at `https://github.com/orgs/<org>/projects/<n>/workflows`.
