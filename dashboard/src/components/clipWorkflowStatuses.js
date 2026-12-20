// Derived from Discovery membership until an explicit editing status is set.
export const INBOX_APPROVED = {
  value: "inbox_approved",
  label: "Inbox approved",
};

export const CLIP_WORKFLOW_STATUSES = [
  {
    value: "not_reviewed",
    label: "Not reviewed",
    className: "bg-zinc-500/15 text-zinc-300 border-zinc-400/20",
  },
  {
    value: "reviewing",
    label: "Reviewing",
    className: "bg-amber-500/15 text-amber-300 border-amber-400/20",
  },
  {
    value: "editing",
    label: "Editing",
    className: "bg-blue-500/15 text-blue-300 border-blue-400/20",
  },
  {
    value: "edited",
    label: "Edited",
    className: "bg-emerald-500/15 text-emerald-300 border-emerald-400/20",
  },
  {
    value: "discarded",
    label: "Discarded",
    className: "bg-red-500/15 text-red-300 border-red-400/20",
  },
  {
    value: "published",
    label: "Published",
    className: "bg-violet-500/15 text-violet-300 border-violet-400/20",
  },
];
