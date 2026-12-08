// Navigation of the agent screens: separate buttons instead of the
// segmented strip, with the open one filled. The
// `group-data-horizontal/tabs:` prefix matches the base component's own
// height rule, so these replace it.
export const TAB_LIST_CLASS =
  'max-w-full flex-wrap gap-2 bg-transparent p-0 group-data-horizontal/tabs:h-auto';
export const TAB_CLASS =
  'flex-none rounded-lg border-border bg-card px-4 group-data-horizontal/tabs:h-9 data-active:border-primary data-active:bg-primary data-active:text-primary-foreground data-active:hover:text-primary-foreground';
