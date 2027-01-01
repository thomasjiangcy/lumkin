import type { Migration } from "#database/migrator.ts";

export const scriptsSayIfTheyPost: Migration = {
  name: "0038_scripts_say_if_they_post",
  statements: [
    `alter table automations add constraint scripts_say_if_they_post
      check ((command is null) = (posts_output is null))`,
  ],
};
