# Changelog

## 0.36.0 (2027-01-02)

### Added

- Send notifications through the relay ([#684](https://github.com/thomasjiangcy/lumkin/pull/684))
- Give Lumkin some life at rest ([#687](https://github.com/thomasjiangcy/lumkin/pull/687))
- Register the iPhone app with the relay ([#686](https://github.com/thomasjiangcy/lumkin/pull/686))

### Fixed

- Go to sign-in once, and keep the model search in reach ([#683](https://github.com/thomasjiangcy/lumkin/pull/683))
- Sway while Lumkin works ([#685](https://github.com/thomasjiangcy/lumkin/pull/685))

## 0.35.0 (2027-01-02)

### Added

- Remind people of what they said they need to get done ([#656](https://github.com/thomasjiangcy/lumkin/pull/656))
- Add a relay for the iPhone app's notifications ([#662](https://github.com/thomasjiangcy/lumkin/pull/662))
- Slide the drawer between steps of different heights ([#673](https://github.com/thomasjiangcy/lumkin/pull/673))
- Keep the current model when another provider is connected ([#669](https://github.com/thomasjiangcy/lumkin/pull/669))
- List each provider's models, and choose one in one step ([#672](https://github.com/thomasjiangcy/lumkin/pull/672))
- Choose the main model, and how hard it thinks, in a card ([#674](https://github.com/thomasjiangcy/lumkin/pull/674))
- Think with Google's models ([#675](https://github.com/thomasjiangcy/lumkin/pull/675))
- Generate and change images with Google ([#678](https://github.com/thomasjiangcy/lumkin/pull/678))
- Choose the image model in "Your models" ([#679](https://github.com/thomasjiangcy/lumkin/pull/679))
- Generate images with an OpenAI key ([#681](https://github.com/thomasjiangcy/lumkin/pull/681))

### Fixed

- Keep a switch-off that lands while something scheduled is edited ([#653](https://github.com/thomasjiangcy/lumkin/pull/653))
- Clear the message box after sending ([#657](https://github.com/thomasjiangcy/lumkin/pull/657))
- Let a lookup wait for a database that's locked for a moment ([#663](https://github.com/thomasjiangcy/lumkin/pull/663))
- Keep a nook's latest 10,000 changes instead of every one ([#664](https://github.com/thomasjiangcy/lumkin/pull/664))
- Slide a drawer up and back down in Safari ([#667](https://github.com/thomasjiangcy/lumkin/pull/667))
- Download large files at the connection's full speed ([#676](https://github.com/thomasjiangcy/lumkin/pull/676))
- Stop helpers quietly when Lumkin goes away ([#680](https://github.com/thomasjiangcy/lumkin/pull/680))
- Slide a nook's dialog away in Safari, and close at once on Escape ([#668](https://github.com/thomasjiangcy/lumkin/pull/668))

## 0.34.0 (2027-01-01)

### Added

- Keep each note to one statement about one thing ([#638](https://github.com/thomasjiangcy/lumkin/pull/638))
- Write old notes that say several things again at night ([#640](https://github.com/thomasjiangcy/lumkin/pull/640))
- Ask once whether a group can know something ([#641](https://github.com/thomasjiangcy/lumkin/pull/641))
- Read a new message at once while Lumkin is busy ([#633](https://github.com/thomasjiangcy/lumkin/pull/633))
- Sign in on another device with a passkey of its own ([#644](https://github.com/thomasjiangcy/lumkin/pull/644))
- Remove a passkey from where you're signed in ([#645](https://github.com/thomasjiangcy/lumkin/pull/645))
- Get back in with a link from the server ([#646](https://github.com/thomasjiangcy/lumkin/pull/646))

## 0.33.0 (2027-01-01)

### Added

- Say more about Lumkin on its page ([#627](https://github.com/thomasjiangcy/lumkin/pull/627))
- Watch Lumkin browse on your machine ([#630](https://github.com/thomasjiangcy/lumkin/pull/630))
- Help set up nooks in groups when it's asked or needed ([#628](https://github.com/thomasjiangcy/lumkin/pull/628))
- Offer to set up nooks in groups ([#629](https://github.com/thomasjiangcy/lumkin/pull/629))
- Take over the browser Lumkin is using, and hand it back ([#632](https://github.com/thomasjiangcy/lumkin/pull/632))
- Ask the owner to sign in on a page Lumkin has open ([#634](https://github.com/thomasjiangcy/lumkin/pull/634))

### Fixed

- Carry the icons' license in the app ([#631](https://github.com/thomasjiangcy/lumkin/pull/631))
- Open sandboxes where NoNewPrivileges is set ([#635](https://github.com/thomasjiangcy/lumkin/pull/635))
- Keep a new sandbox's network still while its first page loads ([#636](https://github.com/thomasjiangcy/lumkin/pull/636))

## 0.32.0 (2026-12-31)

### Added

- Let people with a Lumkin set reminders in groups ([#526](https://github.com/thomasjiangcy/lumkin/pull/526))
- Bring back the recording bubble ([#527](https://github.com/thomasjiangcy/lumkin/pull/527))
- Let Lumkin rename a nook ([#528](https://github.com/thomasjiangcy/lumkin/pull/528))
- Run a program sealed in gVisor ([#535](https://github.com/thomasjiangcy/lumkin/pull/535))
- Build the small Linux system that commands will run in ([#538](https://github.com/thomasjiangcy/lumkin/pull/538))
- Add workspaces that run sealed in gVisor ([#543](https://github.com/thomasjiangcy/lumkin/pull/543))
- Put a refused message back in the box to edit ([#547](https://github.com/thomasjiangcy/lumkin/pull/547))
- Run commands and files in a sandbox on Linux ([#544](https://github.com/thomasjiangcy/lumkin/pull/544))
- Try a sandbox before an update, and say why one can't open ([#548](https://github.com/thomasjiangcy/lumkin/pull/548))
- A lighter sandbox, for everyday work with files ([#550](https://github.com/thomasjiangcy/lumkin/pull/550))
- Say why an update failed ([#551](https://github.com/thomasjiangcy/lumkin/pull/551))
- Let Lumkin see what uses the server's disk ([#552](https://github.com/thomasjiangcy/lumkin/pull/552))
- Let Lumkin see what uses the server's memory ([#553](https://github.com/thomasjiangcy/lumkin/pull/553))
- Put everything a thread is told through one queue ([#554](https://github.com/thomasjiangcy/lumkin/pull/554))
- Send everything Lumkin says through the queue ([#555](https://github.com/thomasjiangcy/lumkin/pull/555))
- Keep the last working system for commands until a new one works ([#556](https://github.com/thomasjiangcy/lumkin/pull/556))
- Ask with a card before sharing a calendar or a nook ([#563](https://github.com/thomasjiangcy/lumkin/pull/563))
- Keep a list of snapshots and where their images are ([#565](https://github.com/thomasjiangcy/lumkin/pull/565))
- Build the server's image with the packages added to it ([#567](https://github.com/thomasjiangcy/lumkin/pull/567))
- Let Lumkin add programs to the snapshot its commands run in ([#569](https://github.com/thomasjiangcy/lumkin/pull/569))
- Use Gmail's regular API instead of its tool server ([#579](https://github.com/thomasjiangcy/lumkin/pull/579))
- Say when Telegram or WhatsApp stops working ([#581](https://github.com/thomasjiangcy/lumkin/pull/581))
- Read and write tags in groups ([#582](https://github.com/thomasjiangcy/lumkin/pull/582))
- Quieter replies, Open buttons and video previews on WhatsApp ([#583](https://github.com/thomasjiangcy/lumkin/pull/583))
- Read reactions, and react ([#584](https://github.com/thomasjiangcy/lumkin/pull/584))
- Stop using a message once it's deleted ([#586](https://github.com/thomasjiangcy/lumkin/pull/586))
- Read the group history someone shares ([#587](https://github.com/thomasjiangcy/lumkin/pull/587))
- Read polls and events with their answers, and send polls ([#590](https://github.com/thomasjiangcy/lumkin/pull/590))
- Search and read files in Google Drive ([#604](https://github.com/thomasjiangcy/lumkin/pull/604))
- Let Lumkin see photos over 5 MB ([#601](https://github.com/thomasjiangcy/lumkin/pull/601))
- Show a preview of photos on WhatsApp ([#602](https://github.com/thomasjiangcy/lumkin/pull/602))
- Let Lumkin see HEIC photos ([#605](https://github.com/thomasjiangcy/lumkin/pull/605))
- Carry the licenses of everything Lumkin includes ([#606](https://github.com/thomasjiangcy/lumkin/pull/606))
- Read Word, Excel and PowerPoint files ([#612](https://github.com/thomasjiangcy/lumkin/pull/612))
- Make and change Word, Excel and PowerPoint files ([#613](https://github.com/thomasjiangcy/lumkin/pull/613))
- Let Lumkin handle requests that leave a sandbox ([#614](https://github.com/thomasjiangcy/lumkin/pull/614))
- Keep credentials out of sandboxes, and add them to requests ([#615](https://github.com/thomasjiangcy/lumkin/pull/615))
- Ask for the credentials a script needs with one card ([#616](https://github.com/thomasjiangcy/lumkin/pull/616))
- Run scripts on a schedule and post what they print ([#621](https://github.com/thomasjiangcy/lumkin/pull/621))
- Tell and ask more in what Lumkin sends by itself ([#619](https://github.com/thomasjiangcy/lumkin/pull/619))
- Let people name and colour their Lumkin ([#617](https://github.com/thomasjiangcy/lumkin/pull/617))
- Offer a better way the first time it fits ([#618](https://github.com/thomasjiangcy/lumkin/pull/618))
- Tell a no to an offer from no answer ([#622](https://github.com/thomasjiangcy/lumkin/pull/622))
- Let Lumkin draw and wear anything people ask for ([#623](https://github.com/thomasjiangcy/lumkin/pull/623))

### Fixed

- Keep a WhatsApp message's id when it's sent again ([#539](https://github.com/thomasjiangcy/lumkin/pull/539))
- Fade icons without shrinking them when asked for less motion ([#541](https://github.com/thomasjiangcy/lumkin/pull/541))
- Answer after the provider refuses a whole thread ([#542](https://github.com/thomasjiangcy/lumkin/pull/542))
- Start again from the new message when what came before is refused ([#545](https://github.com/thomasjiangcy/lumkin/pull/545))
- Leave refused messages out when writing notes ([#546](https://github.com/thomasjiangcy/lumkin/pull/546))
- Check waiting messages before an update, and freeze its migration ([#558](https://github.com/thomasjiangcy/lumkin/pull/558))
- Keep one broken reminder from stopping the others ([#559](https://github.com/thomasjiangcy/lumkin/pull/559))
- Say why there's no reply, and don't let one file or session block a chat ([#560](https://github.com/thomasjiangcy/lumkin/pull/560))
- Keep trying to save messages, and keep a group when it's upgraded ([#561](https://github.com/thomasjiangcy/lumkin/pull/561))
- Say when Google or the backup checks stop working ([#562](https://github.com/thomasjiangcy/lumkin/pull/562))
- Keep the nook builder out of chats for shared nooks ([#564](https://github.com/thomasjiangcy/lumkin/pull/564))
- Always clear up after a stopped update rehearsal ([#568](https://github.com/thomasjiangcy/lumkin/pull/568))
- Stop sandboxes reporting failures that didn't happen ([#566](https://github.com/thomasjiangcy/lumkin/pull/566))
- Send a message once when it's sent again from the page ([#571](https://github.com/thomasjiangcy/lumkin/pull/571))
- Don't let one slow download hold up a whole chat app ([#572](https://github.com/thomasjiangcy/lumkin/pull/572))
- Don't let a hanging service slow down every step ([#573](https://github.com/thomasjiangcy/lumkin/pull/573))
- Don't send a message twice when Lumkin stops while sending it ([#575](https://github.com/thomasjiangcy/lumkin/pull/575))
- Say when a file is still downloading ([#578](https://github.com/thomasjiangcy/lumkin/pull/578))
- Let a nook know it's Lumkin when it keeps it up to date ([#603](https://github.com/thomasjiangcy/lumkin/pull/603))
- Handle large Drive files and Docs with pictures ([#608](https://github.com/thomasjiangcy/lumkin/pull/608))

## 0.31.0 (2026-12-30)

### Added

- Ask the owner before sharing something private with a group ([#476](https://github.com/thomasjiangcy/lumkin/pull/476))
- Release a macOS build made on the owner's Mac ([#482](https://github.com/thomasjiangcy/lumkin/pull/482))
- Answer what Lumkin asks to share from the app ([#481](https://github.com/thomasjiangcy/lumkin/pull/481))
- Let a machine build lumkin-base for its sandboxes ([#480](https://github.com/thomasjiangcy/lumkin/pull/480))
- Let a group always see one note, event or calendar ([#483](https://github.com/thomasjiangcy/lumkin/pull/483))
- Have machines get ready by themselves and say what they have ([#484](https://github.com/thomasjiangcy/lumkin/pull/484))
- Choose a machine and open a sandbox on it ([#490](https://github.com/thomasjiangcy/lumkin/pull/490))
- Limit how sites are visited from home ([#493](https://github.com/thomasjiangcy/lumkin/pull/493))
- Open nooks from a button in your own Telegram chat ([#494](https://github.com/thomasjiangcy/lumkin/pull/494))
- Open pages in a sandbox on a machine ([#498](https://github.com/thomasjiangcy/lumkin/pull/498))
- Open nooks from a button in Telegram groups ([#500](https://github.com/thomasjiangcy/lumkin/pull/500))
- Browse on a person's machines when one is free ([#502](https://github.com/thomasjiangcy/lumkin/pull/502))
- Connect to WhatsApp with a phone number of its own ([#495](https://github.com/thomasjiangcy/lumkin/pull/495))
- Read and write WhatsApp messages ([#509](https://github.com/thomasjiangcy/lumkin/pull/509))
- Set WhatsApp up from a card ([#510](https://github.com/thomasjiangcy/lumkin/pull/510))
- Talk to Lumkin in WhatsApp groups ([#511](https://github.com/thomasjiangcy/lumkin/pull/511))
- Send and get files on WhatsApp ([#512](https://github.com/thomasjiangcy/lumkin/pull/512))
- Let people without a Lumkin open their group's nooks ([#503](https://github.com/thomasjiangcy/lumkin/pull/503))
- Back up everything to a bucket every five minutes ([#496](https://github.com/thomasjiangcy/lumkin/pull/496))
- Bring everything back with lumkin restore ([#501](https://github.com/thomasjiangcy/lumkin/pull/501))
- Set up backups from a card, and say when they fall behind ([#506](https://github.com/thomasjiangcy/lumkin/pull/506))
- Say when the server runs low, and suggest backups ([#507](https://github.com/thomasjiangcy/lumkin/pull/507))
- Refuse a public bucket, and suggest a key for just the one ([#517](https://github.com/thomasjiangcy/lumkin/pull/517))
- Tell Lumkin when a page's styling or scripts didn't load ([#504](https://github.com/thomasjiangcy/lumkin/pull/504))
- Build lumkin-base again every week ([#505](https://github.com/thomasjiangcy/lumkin/pull/505))
- Open a page on Kernel when a site refuses ([#508](https://github.com/thomasjiangcy/lumkin/pull/508))
- Connect Kernel from a card ([#513](https://github.com/thomasjiangcy/lumkin/pull/513))
- Name the snapshot a sandbox starts from ([#515](https://github.com/thomasjiangcy/lumkin/pull/515))
- Run commands and keep files in a machine's sandbox ([#518](https://github.com/thomasjiangcy/lumkin/pull/518))
- Keep a sandbox for five minutes after it was last held ([#519](https://github.com/thomasjiangcy/lumkin/pull/519))
- Let everyone here use a machine its owner shares ([#521](https://github.com/thomasjiangcy/lumkin/pull/521))
- Try an update on a copy of the data first ([#522](https://github.com/thomasjiangcy/lumkin/pull/522))

### Fixed

- Keep recording inside the message box ([#478](https://github.com/thomasjiangcy/lumkin/pull/478))
- Let the install command be run again wherever it stopped ([#485](https://github.com/thomasjiangcy/lumkin/pull/485))
- Ask for Gmail's OK in plain words ([#492](https://github.com/thomasjiangcy/lumkin/pull/492))
- Leave no draft of a nook with someone who can't change it ([#497](https://github.com/thomasjiangcy/lumkin/pull/497))
- Start from what's in use when someone may change a nook again ([#499](https://github.com/thomasjiangcy/lumkin/pull/499))
- Make cards read in order of what matters ([#491](https://github.com/thomasjiangcy/lumkin/pull/491))
- Refuse to rehearse an update where there's no data ([#523](https://github.com/thomasjiangcy/lumkin/pull/523))
- Link to WhatsApp's own page from its card ([#524](https://github.com/thomasjiangcy/lumkin/pull/524))

## 0.30.0 (2026-12-29)

### Added

- Finish what can't be repeated before stopping ([#471](https://github.com/thomasjiangcy/lumkin/pull/471))
- Let Lumkin request an update of itself ([#472](https://github.com/thomasjiangcy/lumkin/pull/472))
- Tell the operator about new releases, with a button to update ([#473](https://github.com/thomasjiangcy/lumkin/pull/473))

## 0.29.0 (2026-12-29)

### Added

- Show Lumkin at work while a nook opens ([#450](https://github.com/thomasjiangcy/lumkin/pull/450))
- Let Lumkin use a web browser ([#447](https://github.com/thomasjiangcy/lumkin/pull/447))
- Share to Lumkin from other apps ([#452](https://github.com/thomasjiangcy/lumkin/pull/452))
- Take recordings sent from the app ([#454](https://github.com/thomasjiangcy/lumkin/pull/454))
- Talk to Lumkin with a microphone button ([#455](https://github.com/thomasjiangcy/lumkin/pull/455))
- Hold an email until you say send ([#456](https://github.com/thomasjiangcy/lumkin/pull/456))
- Let Lumkin watch videos ([#453](https://github.com/thomasjiangcy/lumkin/pull/453))
- Show emails as letters you can send ([#457](https://github.com/thomasjiangcy/lumkin/pull/457))
- Offer what Lumkin could do, right when it would help ([#458](https://github.com/thomasjiangcy/lumkin/pull/458))
- Hold the microphone to talk ([#459](https://github.com/thomasjiangcy/lumkin/pull/459))
- Show an email in the app before it's sent ([#460](https://github.com/thomasjiangcy/lumkin/pull/460))
- Write down a recording before it's sent ([#461](https://github.com/thomasjiangcy/lumkin/pull/461))
- Check your words before sending ([#462](https://github.com/thomasjiangcy/lumkin/pull/462))
- Offer to take over habits in Lumkin's own looks ([#463](https://github.com/thomasjiangcy/lumkin/pull/463))
- Read what's in pins, places, contacts and polls ([#464](https://github.com/thomasjiangcy/lumkin/pull/464))
- Show an email before it's sent ([#465](https://github.com/thomasjiangcy/lumkin/pull/465))
- Tell Lumkin what a message replies to ([#466](https://github.com/thomasjiangcy/lumkin/pull/466))
- Show an invitation before it's sent ([#467](https://github.com/thomasjiangcy/lumkin/pull/467))
- Notice when someone edits a message ([#468](https://github.com/thomasjiangcy/lumkin/pull/468))
- Attach group answers to their question ([#469](https://github.com/thomasjiangcy/lumkin/pull/469))

### Fixed

- Open pictures without a flash or a doubled zoom ([#448](https://github.com/thomasjiangcy/lumkin/pull/448))
- Offer Paste for a copied picture ([#449](https://github.com/thomasjiangcy/lumkin/pull/449))
- Slide the chat with the keyboard ([#451](https://github.com/thomasjiangcy/lumkin/pull/451))

## 0.28.0 (2026-12-29)

### Fixed

- Give the app the release's version ([#441](https://github.com/thomasjiangcy/lumkin/pull/441))
- Let Lumkin share a nook's link ([#443](https://github.com/thomasjiangcy/lumkin/pull/443))
- Open nooks quickly on a slow connection ([#444](https://github.com/thomasjiangcy/lumkin/pull/444))
- Remove what older versions unpacked ([#445](https://github.com/thomasjiangcy/lumkin/pull/445))

## 0.27.0 (2026-12-29)

### Added

- Note what several notes show about someone together ([#397](https://github.com/thomasjiangcy/lumkin/pull/397))
- Send the app to TestFlight with one command ([#398](https://github.com/thomasjiangcy/lumkin/pull/398))
- Note what people are working towards ([#400](https://github.com/thomasjiangcy/lumkin/pull/400))
- Say what it's about to do before work that takes a while ([#401](https://github.com/thomasjiangcy/lumkin/pull/401))
- Send replies with a table as real tables ([#402](https://github.com/thomasjiangcy/lumkin/pull/402))
- Ask what it needs to know when it looks out for someone ([#403](https://github.com/thomasjiangcy/lumkin/pull/403))
- Notify the Lumkin app about what nobody has read ([#404](https://github.com/thomasjiangcy/lumkin/pull/404))
- Let people choose where Lumkin reaches them ([#405](https://github.com/thomasjiangcy/lumkin/pull/405))
- Add the card for Apple's notification key ([#406](https://github.com/thomasjiangcy/lumkin/pull/406))
- Tell the Lumkin app whether notifications are ready ([#407](https://github.com/thomasjiangcy/lumkin/pull/407))
- Show notifications in the Lumkin app ([#408](https://github.com/thomasjiangcy/lumkin/pull/408))
- Keep each nook in a folder and database of its own ([#409](https://github.com/thomasjiangcy/lumkin/pull/409))
- Run a nook's functions in a process of their own ([#410](https://github.com/thomasjiangcy/lumkin/pull/410))
- Add the parts a nook's page is made of ([#411](https://github.com/thomasjiangcy/lumkin/pull/411))
- Add the landing page and a setup guide for agents ([#412](https://github.com/thomasjiangcy/lumkin/pull/412))
- Work out a nook's colours and type from its subject ([#413](https://github.com/thomasjiangcy/lumkin/pull/413))
- Check a nook's code before it runs ([#414](https://github.com/thomasjiangcy/lumkin/pull/414))
- Select text in a held message, and close the keyboard easily ([#417](https://github.com/thomasjiangcy/lumkin/pull/417))
- Publish a nook, change it, and go back ([#416](https://github.com/thomasjiangcy/lumkin/pull/416))
- Open a nook on a sealed page ([#419](https://github.com/thomasjiangcy/lumkin/pull/419))
- Look at a nook in a real browser ([#422](https://github.com/thomasjiangcy/lumkin/pull/422))
- Let Lumkin read written instructions for a kind of work ([#423](https://github.com/thomasjiangcy/lumkin/pull/423))
- Build a nook in a thread of its own ([#426](https://github.com/thomasjiangcy/lumkin/pull/426))
- Make a nook by asking for one ([#427](https://github.com/thomasjiangcy/lumkin/pull/427))
- Let scripts use your nooks, and keep one up to date ([#429](https://github.com/thomasjiangcy/lumkin/pull/429))
- List your nooks, each with a picture ([#430](https://github.com/thomasjiangcy/lumkin/pull/430))
- Open nooks in the app ([#433](https://github.com/thomasjiangcy/lumkin/pull/433))
- Answer in a group without a tag, in ambient mode ([#432](https://github.com/thomasjiangcy/lumkin/pull/432))
- Notice when something new belongs in a nook ([#436](https://github.com/thomasjiangcy/lumkin/pull/436))
- Let a look update the nooks you asked to keep up to date ([#437](https://github.com/thomasjiangcy/lumkin/pull/437))
- Share a nook with a person or a group ([#438](https://github.com/thomasjiangcy/lumkin/pull/438))
- Make nooks when asked ([#439](https://github.com/thomasjiangcy/lumkin/pull/439))

### Fixed

- Let Lumkin say why it's asking to connect something ([#396](https://github.com/thomasjiangcy/lumkin/pull/396))
- Read long messages whole when writing notes ([#399](https://github.com/thomasjiangcy/lumkin/pull/399))
- Make the setup guide harder to get wrong ([#415](https://github.com/thomasjiangcy/lumkin/pull/415))
- Tell agents to curl the setup guide ([#420](https://github.com/thomasjiangcy/lumkin/pull/420))
- Say when a model's answer stops with an error ([#425](https://github.com/thomasjiangcy/lumkin/pull/425))
- Let a nook use its own typefaces by name ([#428](https://github.com/thomasjiangcy/lumkin/pull/428))
- Add a way back inside a nook, and say what's wrong beside the field ([#431](https://github.com/thomasjiangcy/lumkin/pull/431))
- Keep Back working inside a nook in the app ([#434](https://github.com/thomasjiangcy/lumkin/pull/434))
- Keep what a change to a nook isn't given ([#435](https://github.com/thomasjiangcy/lumkin/pull/435))

## 0.26.0 (2026-12-28)

### Added

- Give each Lumkin a home page and privacy policy ([#394](https://github.com/thomasjiangcy/lumkin/pull/394))

### Fixed

- Give looks email ids the email tools take ([#392](https://github.com/thomasjiangcy/lumkin/pull/392))
- Send what Lumkin writes as it wrote it ([#393](https://github.com/thomasjiangcy/lumkin/pull/393))

## 0.25.0 (2026-12-28)

### Fixed

- Finish what's left of a reply before passing on an answer ([#383](https://github.com/thomasjiangcy/lumkin/pull/383))
- Keep to the times Lumkin sets itself ([#384](https://github.com/thomasjiangcy/lumkin/pull/384))
- Notice only real calendar changes, and lapsed notices ([#385](https://github.com/thomasjiangcy/lumkin/pull/385))
- Carry on when Telegram refuses a reply, and tell bots apart ([#387](https://github.com/thomasjiangcy/lumkin/pull/387))
- Keep a card when the browser won't copy, and share the cards' parts ([#388](https://github.com/thomasjiangcy/lumkin/pull/388))

## 0.24.0 (2026-12-27)

### Added

- Look out for each group on its own, and write to the chat app first ([#381](https://github.com/thomasjiangcy/lumkin/pull/381))

## 0.23.0 (2026-12-27)

### Added

- See and change who can see an event ([#375](https://github.com/thomasjiangcy/lumkin/pull/375))
- Think ahead about what's on people's minds ([#378](https://github.com/thomasjiangcy/lumkin/pull/378))
- Go through the notes every night ([#379](https://github.com/thomasjiangcy/lumkin/pull/379))

### Fixed

- Keep an event that comes back to a calendar it left ([#376](https://github.com/thomasjiangcy/lumkin/pull/376))

## 0.22.0 (2026-12-27)

### Added

- Look across everything at once, instead of at each new thing ([#373](https://github.com/thomasjiangcy/lumkin/pull/373))

## 0.21.0 (2026-12-27)

### Added

- Write to people first, once their model is connected ([#367](https://github.com/thomasjiangcy/lumkin/pull/367))
- Let an automation only read, and show it the recent chat ([#368](https://github.com/thomasjiangcy/lumkin/pull/368))
- Let Lumkin set things up for later by itself ([#369](https://github.com/thomasjiangcy/lumkin/pull/369))
- Collect new email and calendar changes, and sort them ([#370](https://github.com/thomasjiangcy/lumkin/pull/370))
- Tell the owner what matters in what's new ([#371](https://github.com/thomasjiangcy/lumkin/pull/371))

## 0.20.0 (2026-12-26)

### Fixed

- Note what people want from Lumkin in general ([#364](https://github.com/thomasjiangcy/lumkin/pull/364))

## 0.19.0 (2026-12-26)

### Added

- Keep the setup cards' text in the shared words, in English and Chinese ([#344](https://github.com/thomasjiangcy/lumkin/pull/344))
- Keep the rest of the page's and the app's text in the shared words ([#345](https://github.com/thomasjiangcy/lumkin/pull/345))
- Keep Telegram's text in the shared words, in English and Chinese ([#346](https://github.com/thomasjiangcy/lumkin/pull/346))
- Choose the language Lumkin's own text is in ([#347](https://github.com/thomasjiangcy/lumkin/pull/347))
- Show the app in the language Lumkin is set to ([#348](https://github.com/thomasjiangcy/lumkin/pull/348))
- Select text, paste files and see message times in the app ([#349](https://github.com/thomasjiangcy/lumkin/pull/349))
- Run an embedding model on the server ([#350](https://github.com/thomasjiangcy/lumkin/pull/350))
- Keep what each step found or touched ([#351](https://github.com/thomasjiangcy/lumkin/pull/351))
- List what Lumkin did under a message in the app ([#352](https://github.com/thomasjiangcy/lumkin/pull/352))
- Remember what people ask, and find it again ([#353](https://github.com/thomasjiangcy/lumkin/pull/353))
- Look up notes for every message ([#355](https://github.com/thomasjiangcy/lumkin/pull/355))
- Start every thread with the pinned notes ([#356](https://github.com/thomasjiangcy/lumkin/pull/356))
- Take structured answers from the ChatGPT and Claude plans ([#358](https://github.com/thomasjiangcy/lumkin/pull/358))
- Write notes from what people say in a thread ([#359](https://github.com/thomasjiangcy/lumkin/pull/359))
- Write notes once a thread goes quiet ([#360](https://github.com/thomasjiangcy/lumkin/pull/360))
- Update private notes when a group says otherwise ([#361](https://github.com/thomasjiangcy/lumkin/pull/361))
- Tell Lumkin who said each note, when and where ([#362](https://github.com/thomasjiangcy/lumkin/pull/362))

### Fixed

- Lay out cards properly on the folding iPhone ([#354](https://github.com/thomasjiangcy/lumkin/pull/354))
- Don't add a note a search already showed ([#357](https://github.com/thomasjiangcy/lumkin/pull/357))

## 0.18.0 (2026-12-25)

### Added

- Start OpenAI at low effort, and Claude with Sonnet 5.6 at medium ([#313](https://github.com/thomasjiangcy/lumkin/pull/313))
- Search the web from the start, and turn it off by asking ([#314](https://github.com/thomasjiangcy/lumkin/pull/314))
- Say when to ask again once the free searches run out, and offer more ([#315](https://github.com/thomasjiangcy/lumkin/pull/315))
- Let Lumkin close the cards it showed ([#316](https://github.com/thomasjiangcy/lumkin/pull/316))
- Tell the model when its tools have changed ([#319](https://github.com/thomasjiangcy/lumkin/pull/319))
- Keep a thread's instructions in the thread, and note what changed ([#321](https://github.com/thomasjiangcy/lumkin/pull/321))
- Give Lumkin its own email tools ([#322](https://github.com/thomasjiangcy/lumkin/pull/322))
- Get email attachments from scripts ([#323](https://github.com/thomasjiangcy/lumkin/pull/323))
- Let Lumkin read its settings ([#329](https://github.com/thomasjiangcy/lumkin/pull/329))
- Know what each Google account allows ([#333](https://github.com/thomasjiangcy/lumkin/pull/333))
- Ask Google for one more permission when a task needs it ([#334](https://github.com/thomasjiangcy/lumkin/pull/334))
- Turn off a Telegram bot's Group Privacy when it's connected ([#335](https://github.com/thomasjiangcy/lumkin/pull/335))
- Tell Lumkin's own calendars from connected ones ([#336](https://github.com/thomasjiangcy/lumkin/pull/336))
- Translate error messages into Simplified Chinese ([#339](https://github.com/thomasjiangcy/lumkin/pull/339))
- Keep step descriptions in the shared words, in English and Chinese ([#340](https://github.com/thomasjiangcy/lumkin/pull/340))
- Keep the cards' text in the shared words, in English and Chinese ([#341](https://github.com/thomasjiangcy/lumkin/pull/341))
- Tell Lumkin to check things itself ([#342](https://github.com/thomasjiangcy/lumkin/pull/342))

### Fixed

- Stop Anthropic refusing requests made with an API key ([#312](https://github.com/thomasjiangcy/lumkin/pull/312))
- Ask what name to use before inviting someone ([#317](https://github.com/thomasjiangcy/lumkin/pull/317))
- Keep the times on past messages when the time zone changes ([#331](https://github.com/thomasjiangcy/lumkin/pull/331))

## 0.17.0 (2026-12-23)

### Added

- Ask "Was it you?" about new sign-ins in the iOS app ([#301](https://github.com/thomasjiangcy/lumkin/pull/301))
- Show the files Lumkin sends in the iOS app ([#302](https://github.com/thomasjiangcy/lumkin/pull/302))
- Label AI work in traces the standard way ([#303](https://github.com/thomasjiangcy/lumkin/pull/303))
- Reconnect from the iOS app ([#304](https://github.com/thomasjiangcy/lumkin/pull/304))
- Keep what each reply was made with ([#305](https://github.com/thomasjiangcy/lumkin/pull/305))

### Fixed

- Accept passkeys from password managers ([#306](https://github.com/thomasjiangcy/lumkin/pull/306))
- Keep an invite link working after a refresh ([#308](https://github.com/thomasjiangcy/lumkin/pull/308))
- Accept the ChatGPT address without its http:// ([#309](https://github.com/thomasjiangcy/lumkin/pull/309))
- Release without the macOS build for now ([#310](https://github.com/thomasjiangcy/lumkin/pull/310))

## 0.15.0 (2026-12-23)

### Added

- Download a video that plays in a thread ([#271](https://github.com/thomasjiangcy/lumkin/pull/271))
- Tell Lumkin when a message was forwarded, and from whom ([#272](https://github.com/thomasjiangcy/lumkin/pull/272))
- Stop a reply from Telegram ([#268](https://github.com/thomasjiangcy/lumkin/pull/268))
- Tell Lumkin when each message was sent ([#275](https://github.com/thomasjiangcy/lumkin/pull/275))
- Update Lumkin with one command, and go back if the new one fails ([#273](https://github.com/thomasjiangcy/lumkin/pull/273))
- Download Telegram files over 20 MB ([#274](https://github.com/thomasjiangcy/lumkin/pull/274))
- Give each group a folder of its own ([#277](https://github.com/thomasjiangcy/lumkin/pull/277))
- Let local workspaces use the whole computer ([#279](https://github.com/thomasjiangcy/lumkin/pull/279))
- Write to Lumkin in the iOS app ([#280](https://github.com/thomasjiangcy/lumkin/pull/280))
- Fold your own long messages ([#281](https://github.com/thomasjiangcy/lumkin/pull/281))
- Add a file store that keeps files in an S3 bucket ([#286](https://github.com/thomasjiangcy/lumkin/pull/286))
- Keep files in your own bucket, and move the ones you have ([#287](https://github.com/thomasjiangcy/lumkin/pull/287))
- Show photos, videos, audio and files in the iOS app ([#291](https://github.com/thomasjiangcy/lumkin/pull/291))
- Send photos, videos and files from the iOS app ([#292](https://github.com/thomasjiangcy/lumkin/pull/292))
- Let Lumkin send files in a thread ([#294](https://github.com/thomasjiangcy/lumkin/pull/294))
- Let the iOS app open setup cards from the page ([#297](https://github.com/thomasjiangcy/lumkin/pull/297))
- Open setup cards in the iOS app ([#298](https://github.com/thomasjiangcy/lumkin/pull/298))
- Send files in Telegram ([#296](https://github.com/thomasjiangcy/lumkin/pull/296))
- Give groups a link to files too big for Telegram ([#299](https://github.com/thomasjiangcy/lumkin/pull/299))

### Fixed

- Keep a video's shape while it loads ([#270](https://github.com/thomasjiangcy/lumkin/pull/270))
- Keep a connected Mac online while it's busy ([#276](https://github.com/thomasjiangcy/lumkin/pull/276))
- Keep a download that starts during a check or a cancel ([#282](https://github.com/thomasjiangcy/lumkin/pull/282))
- Stop messages that are still waiting ([#283](https://github.com/thomasjiangcy/lumkin/pull/283))
- Tell the model the bucket's name, not its address ([#289](https://github.com/thomasjiangcy/lumkin/pull/289))
- Draw one line in a card with nothing between its title and buttons ([#290](https://github.com/thomasjiangcy/lumkin/pull/290))
- Take Lumkin's tag out of a bucket it leaves ([#293](https://github.com/thomasjiangcy/lumkin/pull/293))
- Stay at the latest message when lines above it move ([#295](https://github.com/thomasjiangcy/lumkin/pull/295))

## 0.14.0 (2026-12-23)

### Added

- Lock workspaces to their own folder ([#223](https://github.com/thomasjiangcy/lumkin/pull/223))
- Download Claude Code only once asked to ([#224](https://github.com/thomasjiangcy/lumkin/pull/224))
- Always give threads a workspace ([#226](https://github.com/thomasjiangcy/lumkin/pull/226))
- Keep sign-ins apart from each person's own data ([#228](https://github.com/thomasjiangcy/lumkin/pull/228))
- Give everything an id of its own, apart from its order ([#230](https://github.com/thomasjiangcy/lumkin/pull/230))
- Take each request to its own person's Lumkin ([#229](https://github.com/thomasjiangcy/lumkin/pull/229))
- Give each person their own Claude sign-in ([#231](https://github.com/thomasjiangcy/lumkin/pull/231))
- Invite someone by asking ([#232](https://github.com/thomasjiangcy/lumkin/pull/232))
- Share one Telegram bot between everyone ([#233](https://github.com/thomasjiangcy/lumkin/pull/233))
- Share one Google setup between everyone ([#234](https://github.com/thomasjiangcy/lumkin/pull/234))
- Let everyone add their own computers ([#235](https://github.com/thomasjiangcy/lumkin/pull/235))
- Keep audio from Telegram, and play it on the page ([#238](https://github.com/thomasjiangcy/lumkin/pull/238))
- Connect Cloudflare for turning audio into text ([#240](https://github.com/thomasjiangcy/lumkin/pull/240))
- Transcribe recorded messages before Lumkin reads them ([#241](https://github.com/thomasjiangcy/lumkin/pull/241))
- Let Lumkin transcribe an audio file when it needs the words ([#242](https://github.com/thomasjiangcy/lumkin/pull/242))
- Play videos in a thread, and keep the ones from Telegram ([#243](https://github.com/thomasjiangcy/lumkin/pull/243))
- Say what stopped transcription, and how to fix it ([#245](https://github.com/thomasjiangcy/lumkin/pull/245))
- Transcribe videos recorded as a message ([#246](https://github.com/thomasjiangcy/lumkin/pull/246))
- Transcribe long recordings and videos ([#247](https://github.com/thomasjiangcy/lumkin/pull/247))
- Decode recordings on the server ([#249](https://github.com/thomasjiangcy/lumkin/pull/249))
- Keep Lumkin's design in one file, and check styles against it ([#250](https://github.com/thomasjiangcy/lumkin/pull/250))
- Settle on nine spaces, and check styles against them ([#251](https://github.com/thomasjiangcy/lumkin/pull/251))
- Transcribe recordings on the server itself ([#252](https://github.com/thomasjiangcy/lumkin/pull/252))
- Download what transcribes on the server ([#253](https://github.com/thomasjiangcy/lumkin/pull/253))
- Choose on the page how audio is transcribed ([#256](https://github.com/thomasjiangcy/lumkin/pull/256))
- Add an iOS app that connects with a code ([#255](https://github.com/thomasjiangcy/lumkin/pull/255))
- Choose from Telegram how audio is transcribed ([#257](https://github.com/thomasjiangcy/lumkin/pull/257))
- Turn transcription off by asking ([#258](https://github.com/thomasjiangcy/lumkin/pull/258))
- Say in Telegram that a forgotten key still works ([#259](https://github.com/thomasjiangcy/lumkin/pull/259))
- See where you're signed in, and sign out from there ([#260](https://github.com/thomasjiangcy/lumkin/pull/260))
- Ask "Was it you?" when a new device signs in ([#261](https://github.com/thomasjiangcy/lumkin/pull/261))
- Keep Google calendars in step with Lumkin's own ([#262](https://github.com/thomasjiangcy/lumkin/pull/262))
- Read your threads in the iOS app ([#265](https://github.com/thomasjiangcy/lumkin/pull/265))

### Fixed

- Let Claude say which models a plan has ([#225](https://github.com/thomasjiangcy/lumkin/pull/225))
- Say when a Telegram file is too large, and to use the page ([#237](https://github.com/thomasjiangcy/lumkin/pull/237))
- Keep the thread open when two step results are open ([#248](https://github.com/thomasjiangcy/lumkin/pull/248))
- Keep email addresses out of traces, and log failed calendar checks ([#263](https://github.com/thomasjiangcy/lumkin/pull/263))

## 0.13.0 (2026-12-22)

### Added

- Let an automation send a message where it was set up ([#211](https://github.com/thomasjiangcy/lumkin/pull/211))
- Set up, list, change and delete automations by asking ([#212](https://github.com/thomasjiangcy/lumkin/pull/212))
- Repeat automations by the calendar's rules ([#213](https://github.com/thomasjiangcy/lumkin/pull/213))
- Say when an automation's run fails ([#214](https://github.com/thomasjiangcy/lumkin/pull/214))
- Keep calendars for the owner and their groups, by asking ([#215](https://github.com/thomasjiangcy/lumkin/pull/215))
- Repeat events, and change one date, the later ones or all ([#216](https://github.com/thomasjiangcy/lumkin/pull/216))
- Let Lumkin search its threads and calendar with SQL ([#217](https://github.com/thomasjiangcy/lumkin/pull/217))
- Share a calendar with a group, as much or as little as asked ([#218](https://github.com/thomasjiangcy/lumkin/pull/218))
- Send plain reminders without the model ([#219](https://github.com/thomasjiangcy/lumkin/pull/219))
- Remind before events on the calendar ([#221](https://github.com/thomasjiangcy/lumkin/pull/221))

### Fixed

- Keep Lumkin's bubble on the page when a step's text is long ([#207](https://github.com/thomasjiangcy/lumkin/pull/207))
- Keep what everyone said when a group thread is summarised ([#220](https://github.com/thomasjiangcy/lumkin/pull/220))

## 0.12.0 (2026-12-22)

### Added

- Join a machine to Lumkin and keep it connected ([#197](https://github.com/thomasjiangcy/lumkin/pull/197))
- Add a machine from a card, with one command to run on it ([#199](https://github.com/thomasjiangcy/lumkin/pull/199))
- Use Lucide's icons in place of hand-drawn ones ([#201](https://github.com/thomasjiangcy/lumkin/pull/201))
- List, rename and remove machines by asking ([#202](https://github.com/thomasjiangcy/lumkin/pull/202))
- Keep a machine connected in the background ([#203](https://github.com/thomasjiangcy/lumkin/pull/203))
- Let machines update themselves to Lumkin's release ([#205](https://github.com/thomasjiangcy/lumkin/pull/205))

## 0.11.0 (2026-12-22)

### Added

- Keep the owner's time zone and give the time in it ([#190](https://github.com/thomasjiangcy/lumkin/pull/190))
- Run an automation once when it's due, in a thread of its own ([#191](https://github.com/thomasjiangcy/lumkin/pull/191))
- Show cards without waiting on them, pinned above the message box ([#192](https://github.com/thomasjiangcy/lumkin/pull/192))
- Open the Google and model setups in a drawer ([#193](https://github.com/thomasjiangcy/lumkin/pull/193))
- Release an executable for macOS on Apple silicon ([#194](https://github.com/thomasjiangcy/lumkin/pull/194))

### Fixed

- Limit request size, and stop strangers blocking sign-in ([#195](https://github.com/thomasjiangcy/lumkin/pull/195))

## 0.10.0 (2026-12-21)

### Added

- Sign in to the local dev server with a one-use link ([#138](https://github.com/thomasjiangcy/lumkin/pull/138))
- Know who wrote each message, starting with the owner ([#139](https://github.com/thomasjiangcy/lumkin/pull/139))
- Connect a Telegram bot when the owner asks ([#140](https://github.com/thomasjiangcy/lumkin/pull/140))
- Pair the owner's Telegram account through their bot ([#141](https://github.com/thomasjiangcy/lumkin/pull/141))
- Leave Telegram groups anyone but the owner adds the bot to ([#143](https://github.com/thomasjiangcy/lumkin/pull/143))
- Put the owner's Telegram messages in a thread of their own ([#146](https://github.com/thomasjiangcy/lumkin/pull/146))
- Send Lumkin's replies back to the owner on Telegram, with typing ([#147](https://github.com/thomasjiangcy/lumkin/pull/147))
- Add connection links that open a connection's card on its own page ([#148](https://github.com/thomasjiangcy/lumkin/pull/148))
- Add a connection link for connecting a model ([#149](https://github.com/thomasjiangcy/lumkin/pull/149))
- Show asks as cards with buttons on Telegram ([#151](https://github.com/thomasjiangcy/lumkin/pull/151))
- Stop using a Telegram bot whose token is refused, and ask to connect it again ([#152](https://github.com/thomasjiangcy/lumkin/pull/152))
- Say when the model stops accepting Lumkin, and tell Telegram when a turn fails ([#153](https://github.com/thomasjiangcy/lumkin/pull/153))
- Search with Parallel's free tier once the owner says yes ([#154](https://github.com/thomasjiangcy/lumkin/pull/154))
- Sign in to Parallel, and have Lumkin make its own key ([#155](https://github.com/thomasjiangcy/lumkin/pull/155))
- Take photos and documents the owner sends on Telegram as files ([#156](https://github.com/thomasjiangcy/lumkin/pull/156))
- Project each message's text and each tool call into tables of their own ([#157](https://github.com/thomasjiangcy/lumkin/pull/157))
- Keep Telegram files Lumkin couldn't get, and fetch them with fetch_files ([#159](https://github.com/thomasjiangcy/lumkin/pull/159))
- Send telemetry over plain OTLP instead of Sentry's SDK ([#160](https://github.com/thomasjiangcy/lumkin/pull/160))
- Keep a lapsed plan in use, and offer to switch from the notice ([#170](https://github.com/thomasjiangcy/lumkin/pull/170))
- Show each card's service logo the way the disconnected cards do ([#172](https://github.com/thomasjiangcy/lumkin/pull/172))
- Open long threads on their latest turns, and load earlier ones on scrolling up ([#175](https://github.com/thomasjiangcy/lumkin/pull/175))
- Load a tool's output only when its step is opened ([#177](https://github.com/thomasjiangcy/lumkin/pull/177))
- Leave out finished turns' steps unless they're shown ([#178](https://github.com/thomasjiangcy/lumkin/pull/178))
- Disconnect Google, a model or web search by asking ([#179](https://github.com/thomasjiangcy/lumkin/pull/179))
- Disconnect Telegram by asking ([#180](https://github.com/thomasjiangcy/lumkin/pull/180))
- Know who wrote each message ([#181](https://github.com/thomasjiangcy/lumkin/pull/181))
- Give group threads nothing private ([#182](https://github.com/thomasjiangcy/lumkin/pull/182))
- Save what's said in the owner's Telegram groups ([#186](https://github.com/thomasjiangcy/lumkin/pull/186))
- Answer in a Telegram group when tagged or replied to ([#187](https://github.com/thomasjiangcy/lumkin/pull/187))
- Tell a group only that Lumkin couldn't answer, and the owner why ([#188](https://github.com/thomasjiangcy/lumkin/pull/188))

### Fixed

- Ask the owner to start a new Telegram bot when they replace theirs ([#145](https://github.com/thomasjiangcy/lumkin/pull/145))
- Let each model provider word its own failures, so the ChatGPT plan's limit is a plan's ([#163](https://github.com/thomasjiangcy/lumkin/pull/163))
- Say "Reconnect" in failed replies, as the disconnected notice does ([#173](https://github.com/thomasjiangcy/lumkin/pull/173))
- Reconnect soon after a drop, and say so only when a try has failed ([#176](https://github.com/thomasjiangcy/lumkin/pull/176))
- Keep files sent in a group out of the owner's workspace ([#183](https://github.com/thomasjiangcy/lumkin/pull/183))
- Say a new message came first when a tool call is skipped ([#184](https://github.com/thomasjiangcy/lumkin/pull/184))

## 0.9.0 (2026-12-10)

### Added

- Trace which account an MCP call was made as ([#106](https://github.com/thomasjiangcy/lumkin/pull/106))
- Fold a turn's steps into one line ([#107](https://github.com/thomasjiangcy/lumkin/pull/107))
- Prototype threads in the workbench ([#110](https://github.com/thomasjiangcy/lumkin/pull/110))
- Start a thread on a message in main ([#111](https://github.com/thomasjiangcy/lumkin/pull/111))
- Let a thread read main up to its message's turn ([#112](https://github.com/thomasjiangcy/lumkin/pull/112))
- List main's threads when it's read ([#114](https://github.com/thomasjiangcy/lumkin/pull/114))
- Open a thread from its line under a message in main ([#116](https://github.com/thomasjiangcy/lumkin/pull/116))
- Start a thread on a reply of Lumkin's in main ([#117](https://github.com/thomasjiangcy/lumkin/pull/117))
- Show which threads have replies not yet read ([#118](https://github.com/thomasjiangcy/lumkin/pull/118))
- Let Lumkin answer a message in a thread of its own ([#119](https://github.com/thomasjiangcy/lumkin/pull/119))
- Steer Lumkin to threads, and scroll like a chat ([#121](https://github.com/thomasjiangcy/lumkin/pull/121))
- Open a thread at what's new ([#122](https://github.com/thomasjiangcy/lumkin/pull/122))
- Hide Lumkin's steps unless the owner asks to see them ([#123](https://github.com/thomasjiangcy/lumkin/pull/123))
- Show messages in bubbles, as a messaging app does ([#124](https://github.com/thomasjiangcy/lumkin/pull/124))
- Show a thread's line as the foot of its message's bubble ([#127](https://github.com/thomasjiangcy/lumkin/pull/127))
- Let read_file show the model pictures and PDFs ([#128](https://github.com/thomasjiangcy/lumkin/pull/128))
- Name settings by namespace, as ui.show_steps ([#129](https://github.com/thomasjiangcy/lumkin/pull/129))
- Let Lumkin connect and switch models, once the owner says so ([#132](https://github.com/thomasjiangcy/lumkin/pull/132))
- Let Lumkin pick the provider's model and how hard it thinks ([#133](https://github.com/thomasjiangcy/lumkin/pull/133))
- Say in main when a thread waits for the owner's answer ([#135](https://github.com/thomasjiangcy/lumkin/pull/135))
- Say that a model switch is for every thread ([#136](https://github.com/thomasjiangcy/lumkin/pull/136))

### Fixed

- Make two flaky server tests deterministic ([#109](https://github.com/thomasjiangcy/lumkin/pull/109))
- Give a thread its own copy of Claude Code's conversation ([#113](https://github.com/thomasjiangcy/lumkin/pull/113))
- Close an idle Claude Code process instead of leaving it running ([#120](https://github.com/thomasjiangcy/lumkin/pull/120))
- Say nothing in main when handing a message to a thread ([#126](https://github.com/thomasjiangcy/lumkin/pull/126))
- Show a thread's latest reply in plain words under its message ([#125](https://github.com/thomasjiangcy/lumkin/pull/125))
- Name setting changes and thread answers in plain words ([#130](https://github.com/thomasjiangcy/lumkin/pull/130))
- Give a resumed Claude Code session Lumkin's current instructions and tools ([#131](https://github.com/thomasjiangcy/lumkin/pull/131))
- Tell a switch the owner answered by connecting what they connected ([#137](https://github.com/thomasjiangcy/lumkin/pull/137))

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
