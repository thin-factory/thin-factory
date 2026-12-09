# Linear usage

How to reach Linear from a Step run. `providers/tracker/linear/mapping.md` says what the Thin Factory's terms are in Linear.

## Calls

Send GraphQL to `https://api.linear.app/graphql` with a POST request. The `Authorization` header is the value of `LINEAR_API_KEY`, without a `Bearer` prefix.

```bash
curl -s https://api.linear.app/graphql \
  -H "Authorization: $LINEAR_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"query":"{ viewer { id name } }"}'
```

A connected Linear MCP server may be used instead, when the Harness has one. The facts below still hold.

## Reads

- **The Thin Factory's own user**: `viewer { id name }`.
- **Every team the key sees**: `teams { nodes { key name } }`.
- **Every Linear project the key sees**: `projects(first: 100, after: <cursor>) { nodes { name slugId url teams { nodes { key } } } pageInfo { hasNextPage endCursor } }`.
- **The team, its states and labels**: `teams(filter: { key: { eq: "KUD" } }) { nodes { id states { nodes { id name type color position } } labels { nodes { id name } } } }`. Workspace labels come from `issueLabels(filter: { team: { null: true } })`. Add `gitAutomationStates { nodes { event state { name } } }` for the team's pull request automations.
- **Issues in a status**: `issues(filter: { project: { slugId: { eq: "1a2b3c4d5e6f" } }, state: { name: { in: ["Backlog", "Todo"] } } }, first: 100, after: <cursor>)`. Ask for `id identifier title description priority sortOrder createdAt creator { id } state { name type } labels { nodes { id name } } parent { identifier } children { nodes { identifier state { type } } } inverseRelations { nodes { type issue { identifier state { type } } } }`, and follow `pageInfo { hasNextPage endCursor }` until the last page.
- **Who changed a field**: `issue(id: "KUD-42") { history(first: 100) { nodes { createdAt actor { id } fromTitle toTitle updatedDescription fromPriority toPriority addedLabelIds removedLabelIds fromState { name } toState { name } } } }`. Compare each `actor` with the `viewer`.
- **Comments**: `issue(id: "KUD-42") { comments { nodes { body user { id } createdAt } } }`.

## Writes

- **Change fields or status**: `issueUpdate(id: "KUD-42", input: { title, description, priority, stateId, labelIds, sortOrder })`. `labelIds` replaces every label, so send the labels the Issue keeps too. To add a single label, use `issueAddLabel(id: "KUD-42", labelId: "<id>")` instead.
- **Move an Issue between two others**: set its `sortOrder` halfway between theirs. Linear's values are absolute, so never set small numbers like 1, 2, 3.
- **Create an Issue**: `issueCreate(input: { teamId, title, description, stateId, priority, labelIds })`.
- **Create a Sub-Issue**: `issueCreate(input: { teamId, title, description, parentId, stateId, priority })`.
- **Add a Blocker**: `issueRelationCreate(input: { issueId: "<Blocker id>", relatedIssueId: "<blocked id>", type: blocks })`.
- **Create a status**: `workflowStateCreate(input: { teamId, name, type, color, position })`. `type`, `color` and the order come from `providers/tracker/linear/mapping.md`. Set `position` halfway between the positions of its nearest neighbours in that order that the team has, as with `sortOrder`. With a neighbour on one side only, set it past that neighbour. Never set small numbers like 1, 2, 3.
- **Change a status's color or order**: `workflowStateUpdate(id: "<state id>", input: { color, position })`. Linear can't change a state's `type`.
- **Create a label**: `issueLabelCreate(input: { teamId, name })`.
- **Post a Report or Status Line**: `commentCreate(input: { issueId: "<id>", body: "<markdown>" })`.

Every mutation returns `success`. Check it, and treat `false` or a GraphQL `errors` entry as a failed write.
