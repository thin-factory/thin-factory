import { z } from "zod";
import { ISSUE_PRIORITIES, ISSUE_STATUSES, type Issue } from "../domain/issue.ts";

export class IssueSchema {
  static readonly SCHEMA: z.ZodType<Issue> = z.object({
    id: z.string().min(1),
    identifier: z.string().min(1),
    title: z.string(),
    description: z.string(),
    status: z.enum(ISSUE_STATUSES),
    priority: z.enum(ISSUE_PRIORITIES),
    rank: z.number(),
    held: z.boolean(),
    needsOwner: z.boolean(),
    blockers: z.array(z.object({ id: z.string().min(1), status: z.enum(ISSUE_STATUSES) })),
  });
}
