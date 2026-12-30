# Coding standards

## Before editing

Read a neighboring implementation and its tests. Follow the conventions of the layer you are changing. Agree on shared interfaces and file ownership before dividing work among agents. Task boundaries should never determine the final directory structure.

## Client

- Use `screens/` for route composition, `components/` for UI and adjacent stories, `lib/` for shared utilities such as `formatUtils.ts`, and `transport/` for API calls and response types.
- Keep related markup, small helpers and private types together. Extract a component when it has independent behavior or multiple callers. Avoid feature directories and catch-all type files.
- Return typed errors from transport. Handle account refresh and privileged state in React through explicit callbacks. Clear sensitive data immediately when access is lost. Avoid new global window events.

## Styling

- Use Tailwind utilities and existing theme tokens. The only permitted stylesheet is `apps/client/src/index.css`. Reserve it for imports, shared tokens and global behavior. Keep component styling in markup.
- Use standard sizes, colors and breakpoints. For example, use `p-3`, `text-sm` and `md:grid-cols-2`. Avoid arbitrary values, arbitrary properties and custom media queries. Selector variants such as `data-[state=open]:block` are fine.
- Use inline styles only for runtime data such as a measured width or for third-party APIs that require them. Apply button and widget state changes immediately without transitions.
- Client lint checks stylesheets and Tailwind values. Existing exceptions in `apps/client/scripts/eslint/legacy-values.json` are limited by file, value and count. Reduce counts as you replace them. Never expand the list to silence lint.

## Server

Group Go packages by responsibility. Keep authentication and persistence in `accounts`, analytics calculations in `analytics`, and request validation and wiring in `accounthttp`. Keep contracts and counting rules in code and tests. Avoid duplicate API guides in source directories.

## Integration review

Review the complete diff across contributors. Check folder placement, dependency direction, duplicated code, unnecessary abstractions and styling. Run `pnpm check` and relevant browser and Storybook tests. Verify access changes against the real API and benchmark contention when changing database reads.
