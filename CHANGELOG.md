# Changelog

## 0.8.0 (2026-12-05)

### Added

- Draw connecting Google in the conversation, for review ([#100](https://github.com/thomasjiangcy/lumkin/pull/100))
- Call connected services from scripts, with a codemode tool ([#101](https://github.com/thomasjiangcy/lumkin/pull/101))
- Connect Google accounts, with a connect tool ([#102](https://github.com/thomasjiangcy/lumkin/pull/102))
- Connect Google from the card in the conversation ([#103](https://github.com/thomasjiangcy/lumkin/pull/103))

### Fixed

- Close the message box until a model is connected ([#99](https://github.com/thomasjiangcy/lumkin/pull/99))

## 0.7.0 (2026-12-04)

### Added

- Fetch only a page's main content, with Defuddle ([#81](https://github.com/thomasjiangcy/lumkin/pull/81))
- Show the model's thinking in the conversation ([#82](https://github.com/thomasjiangcy/lumkin/pull/82))
- Ask the ChatGPT plan's model for summaries of its thinking ([#83](https://github.com/thomasjiangcy/lumkin/pull/83))
- Open a tool's line to read it in full ([#84](https://github.com/thomasjiangcy/lumkin/pull/84))
- A brand board, and the flame as Lumkin's mark ([#85](https://github.com/thomasjiangcy/lumkin/pull/85))
- Put the flame in the app ([#86](https://github.com/thomasjiangcy/lumkin/pull/86))
- Drop the top bar, and greet with the flame ([#87](https://github.com/thomasjiangcy/lumkin/pull/87))
- Let the model see the files a message has ([#88](https://github.com/thomasjiangcy/lumkin/pull/88))
- Attach files to a message from the page ([#89](https://github.com/thomasjiangcy/lumkin/pull/89))
- Attach files pasted into the message box ([#90](https://github.com/thomasjiangcy/lumkin/pull/90))
- Copy a message's files into the thread's workspace ([#91](https://github.com/thomasjiangcy/lumkin/pull/91))

### Fixed

- Show Send again once a turn ends after connecting search ([#80](https://github.com/thomasjiangcy/lumkin/pull/80))

## 0.6.0 (2026-12-03)

### Added

- Say why a turn failed, on the conversation page ([#74](https://github.com/thomasjiangcy/lumkin/pull/74))
- Edit files by replacing exact text ([#75](https://github.com/thomasjiangcy/lumkin/pull/75))
- Fetch web pages as Markdown ([#76](https://github.com/thomasjiangcy/lumkin/pull/76))
- Search the web with Parallel ([#77](https://github.com/thomasjiangcy/lumkin/pull/77))
- Ask to connect web search in the conversation ([#78](https://github.com/thomasjiangcy/lumkin/pull/78))

## 0.5.0 (2026-12-02)

### Added

- Connect the model with an OpenAI API key, while Lumkin runs ([#61](https://github.com/thomasjiangcy/lumkin/pull/61))
- Say the model is connected, then greet ([#62](https://github.com/thomasjiangcy/lumkin/pull/62))
- Connect the model with an Anthropic API key, after picking a provider ([#65](https://github.com/thomasjiangcy/lumkin/pull/65))
- Check whether Claude Code is signed in, after picking Anthropic ([#66](https://github.com/thomasjiangcy/lumkin/pull/66))
- Sign in to Claude Code from the card, in its own terminal ([#67](https://github.com/thomasjiangcy/lumkin/pull/67))
- Use the Claude plan as the model, through Claude Code ([#68](https://github.com/thomasjiangcy/lumkin/pull/68))
- Let Claude use Lumkin's tools on the Claude plan ([#69](https://github.com/thomasjiangcy/lumkin/pull/69))
- Handle stops, plan limits and sign-in failures on the Claude plan ([#70](https://github.com/thomasjiangcy/lumkin/pull/70))
- Compact Claude plan threads, with summaries taken aside ([#71](https://github.com/thomasjiangcy/lumkin/pull/71))
- Use the Claude plan from a released Lumkin ([#72](https://github.com/thomasjiangcy/lumkin/pull/72))

## 0.4.0 (2026-12-01)

### Added

- Show a sent message at once, and glide it to the top ([#47](https://github.com/thomasjiangcy/lumkin/pull/47))
- Stop a turn at once ([#49](https://github.com/thomasjiangcy/lumkin/pull/49))
- Turn Send into Stop while Lumkin works ([#50](https://github.com/thomasjiangcy/lumkin/pull/50))
- Tell Lumkin where a turn was stopped ([#51](https://github.com/thomasjiangcy/lumkin/pull/51))
- Compact a thread that grows too long ([#52](https://github.com/thomasjiangcy/lumkin/pull/52))
- Summarise ahead of time, in the background ([#53](https://github.com/thomasjiangcy/lumkin/pull/53))
- Keep secrets encrypted in the database ([#54](https://github.com/thomasjiangcy/lumkin/pull/54))
- Stream model calls ([#55](https://github.com/thomasjiangcy/lumkin/pull/55))
- Sign in to ChatGPT to use its plan ([#56](https://github.com/thomasjiangcy/lumkin/pull/56))
- Connect the model from the chat, by signing in to ChatGPT ([#57](https://github.com/thomasjiangcy/lumkin/pull/57))

### Fixed

- Send /setup on to the conversation once there's an owner ([#58](https://github.com/thomasjiangcy/lumkin/pull/58))
- End a session's update streams when it signs out ([#59](https://github.com/thomasjiangcy/lumkin/pull/59))

## 0.3.0 (2026-11-30)

### Added

- Build the setup page with Effect UI ([#28](https://github.com/thomasjiangcy/lumkin/pull/28))
- Call the API from the setup page through its typed client ([#30](https://github.com/thomasjiangcy/lumkin/pull/30))
- Add Lumkin's colours as CSS tokens ([#31](https://github.com/thomasjiangcy/lumkin/pull/31))
- Make Lumkin's colours flat, with a light and a dark set ([#32](https://github.com/thomasjiangcy/lumkin/pull/32))
- Set the setup page in Lumkin's type, with a raised button ([#33](https://github.com/thomasjiangcy/lumkin/pull/33))
- Build the sign-in page with Effect UI ([#34](https://github.com/thomasjiangcy/lumkin/pull/34))
- Keep one main thread, which always exists ([#36](https://github.com/thomasjiangcy/lumkin/pull/36))
- Reach the main thread by name, and start no others ([#38](https://github.com/thomasjiangcy/lumkin/pull/38))
- Give a reader only the events after the last it has ([#39](https://github.com/thomasjiangcy/lumkin/pull/39))
- Tell a listening page when a thread has something new ([#40](https://github.com/thomasjiangcy/lumkin/pull/40))
- End a turn as failed when its step keeps failing ([#41](https://github.com/thomasjiangcy/lumkin/pull/41))
- Show the main conversation at /, for the owner only ([#42](https://github.com/thomasjiangcy/lumkin/pull/42))
- Send messages from the conversation, and keep it live ([#44](https://github.com/thomasjiangcy/lumkin/pull/44))
- Move a message sent here to the top, and add a jump to the latest ([#45](https://github.com/thomasjiangcy/lumkin/pull/45))

## 0.2.0 (2026-11-27)

### Added

- Add lumkin init, which prints a one-time link to set up the owner ([#22](https://github.com/thomasjiangcy/lumkin/pull/22))
- Make the owner's passkey from the setup link ([#23](https://github.com/thomasjiangcy/lumkin/pull/23))
- Sign in with the owner's passkey, and require it for the API ([#24](https://github.com/thomasjiangcy/lumkin/pull/24))

## 0.1.0 (2026-11-27)

### Added

- Add the server with a health endpoint
- Manage the sqlite database with the server
- Export logs, metrics and traces
- Send telemetry to sentry
- Migrate the database on startup
- Add the event log
- Add the inbox
- Claim conversations
- Refuse events from a worker that lost its claim
- Run one iteration of a turn
- Run workers in a loop
- Define the event types
- Build the prompt from the log
- Call the model and record its reply
- Add the local environment
- Run the tools the model calls ([#1](https://github.com/thomasjiangcy/lumkin/pull/1))
- Add file and shell tools, and keep long results for reading in pieces ([#2](https://github.com/thomasjiangcy/lumkin/pull/2))
- Add a conversations table ([#3](https://github.com/thomasjiangcy/lumkin/pull/3))
- Add an API to start conversations, send messages and read them ([#4](https://github.com/thomasjiangcy/lumkin/pull/4))
- Start workers that answer messages ([#5](https://github.com/thomasjiangcy/lumkin/pull/5))
- Wake idle workers when a message arrives ([#6](https://github.com/thomasjiangcy/lumkin/pull/6))
- Accept an idempotency key when sending a message ([#7](https://github.com/thomasjiangcy/lumkin/pull/7))
- Keep file contents once, under their hash ([#8](https://github.com/thomasjiangcy/lumkin/pull/8))
- Upload files and attach them to messages ([#9](https://github.com/thomasjiangcy/lumkin/pull/9))
- Count workers' looks at the inbox and trace only real work ([#12](https://github.com/thomasjiangcy/lumkin/pull/12))
- Measure how long the oldest message has waited in the inbox ([#13](https://github.com/thomasjiangcy/lumkin/pull/13))
- Choose the host to listen on and where model requests go ([#14](https://github.com/thomasjiangcy/lumkin/pull/14))
- Build Lumkin as a single executable ([#15](https://github.com/thomasjiangcy/lumkin/pull/15))
- Release signed tags as Linux executables ([#16](https://github.com/thomasjiangcy/lumkin/pull/16))

### Fixed

- Undo every pending migration when one fails
