# Help someone set up Lumkin

**Follow the full text of this page, not a summary of it.** Web tools often shorten pages, and the commands and warnings get lost. If you can't see the commands for each step, get all of it first: `curl -fsSL https://heylumkin.com/setup.md`

Lumkin is an assistant for them and their family, which they host themselves. Each person gets their own, and it can join the family's group chat. They talk to it on its own web page, on Telegram or on WhatsApp, and it can keep track of their email and calendars. Code: https://github.com/thomasjiangcy/lumkin

By the end, Lumkin runs on a Linux server that stays on, at an HTTPS address, and they've signed in and had a first reply from it.

## How to work with them

- **You do the typing.** Run the commands yourself, over SSH if the server is elsewhere. Say in a few words what each step is for. If you have no shell on their computer, say so now: they'd have to paste each command themselves, so an agent that runs on their computer would suit this better.
- **They do what only they can:** signing up, paying, making the passkey, and signing in to their accounts. Give them one thing to do at a time, then wait.
- **Keep secrets out of this chat.** Passwords, API keys, bot tokens and sign-in addresses go straight into Lumkin's page or the service's own. The exceptions are links that reach you but are theirs to open: the passkey link in step 4, and exe.dev's sign-up links. Give them those here, and don't open them or save them anywhere.
- **Ask before** anything that costs money, makes something public, or changes what's already on their server.
- **Find out before you ask.** If you can check something yourself, check it.
- Assume they haven't run a server before, until they show otherwise.

## Tell them first

Say this briefly, in your own words, before you change anything:

- They need a Linux server that stays on, and a ChatGPT or Claude plan, or an API key for either. The server usually costs money each month.
- Lumkin can run commands, and they can use the internet. They run in a sandbox that holds only the folder it's working in, so they can't open the rest of the server. Lumkin itself gets an account there that can't use `sudo`. It's still best to give it a server with nothing else that matters on it.
- They can share it with their family. Each person's chats, files and sign-ins are kept apart from the others', and everyone in a group sees what's said there. Whoever looks after the server could open everything stored on it, so that should be someone they all trust.
- A web page, file or message can still try to trick Lumkin into something, using what the person it's helping has connected. They should connect only what they want it to use.
- It's in early development, and things break. Updates keep their data, but they should set up backups, and not rely on it for anything they can't afford to lose.

## 1. Choose where it runs

Ask whether they already have a Linux server they'd like to use. Then settle two things: the server and the address.

**The server** needs Linux on x64 or arm64, systemd, outgoing internet access, and a user who can use `sudo`, to set things up with. 2 CPUs, 4 GB of memory and 25 GB of disk is a size known to work well. There's no build for macOS or Windows.

**The address** must be HTTPS and reachable from their phone and computer. Choose it with care: passkeys belong to its domain, so it can't change later without starting again.

Any server that meets this is fine. If they don't have one, lay out the choice and let them pick:

|                                            | Good                                                                  | The catch                                                                                                                                                                   |
| ------------------------------------------ | --------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Any server provider, with their own domain | The address is theirs, so they can change provider later and keep it  | A domain to buy, and more to set up                                                                                                                                         |
| A computer at home that stays on           | No monthly bill for a server                                          | It has to stay on, and be reachable over HTTPS                                                                                                                              |
| [exe.dev](https://exe.dev)                 | The shortest route: it handles HTTPS and gives each server an address | A monthly subscription, and the server may stop if that ends. Unless they use their own domain, the address is exe.dev's, so leaving means a new address and starting again |

If they'd rather keep Lumkin off the public internet, [Tailscale](https://tailscale.com) gives any of these servers an HTTPS address that only their own devices can open. "On Tailscale" below has what that changes.

Lumkin's maker runs theirs on exe.dev, and gets nothing for the mention. Look up current prices for whatever they're considering, and tell them before they choose. exe.dev's are at https://exe.dev/pricing.

### SSH

You reach the server with an SSH key on their computer. Look for one first (`ls ~/.ssh/*.pub`). If there's none, explain that it's a small file that proves it's them, and ask to make one. Never replace a key that's there.

```sh
mkdir -p -m 700 ~/.ssh
ssh-keygen -q -t ed25519 -N '' -f ~/.ssh/id_ed25519
```

That key has no passphrase, so whoever can use their account on this computer can use it. If they'd rather have one, they run `ssh-keygen -t ed25519` in their own terminal and type it there.

The first time you connect to a server, add `-o StrictHostKeyChecking=accept-new`, or the command may wait for an answer you can't see. It trusts whatever answers, so if the server's fingerprint is published, check that first.

To run a block from this page on the server, send it like this. The quotes around `'REMOTE'` matter, because without them parts of it are filled in on the wrong computer:

```sh
ssh SERVER 'bash -s' <<'REMOTE'
...the block...
REMOTE
```

### On exe.dev

1. Before you first connect, check that it's really exe.dev: one of the fingerprints this prints must be on https://exe.dev/docs/faq/host-key.md. If none is, stop and tell them.

   ```sh
   ssh-keyscan exe.dev 2>/dev/null | ssh-keygen -lf -
   ```

2. If they have no account, follow "First-time signup" in exe.dev's own instructions for agents: https://raw.githubusercontent.com/boldsoftware/exe.dev/main/skill/SKILL.md. They give you their email address, open the links, and pay.
3. A paid ChatGPT plan gets them a 7-day trial with no card. It starts with the first server. Tell them the day it ends, and that they need to subscribe by then.
4. Check that `ssh exe.dev billing plan` shows an active plan. Signing up can finish without one.
5. Pick a name together. It becomes the address, `https://NAME.exe.xyz`, and it can be taken already, so ask for a second choice. For their own domain instead, read https://exe.dev/docs/cnames.md before going on.
6. Once they agree, make the server in the region nearest to them, and point its address at Lumkin's port. The regions are at https://exe.dev/docs/regions.md, and `REGION` is the short name in lower case, such as `sgp`:

   ```sh
   ssh exe.dev set-region REGION
   ssh exe.dev new --name=NAME --cpu=2 --memory=4GB --disk=25GB
   ssh exe.dev share port NAME 4000
   ```

7. Reach the server with `ssh NAME.exe.xyz`.

The address stays behind exe.dev's own sign-in for now. You'll open it in step 3. **Never delete or rename this server to fix a problem:** the passkey belongs to its name, and after a day anyone can take that name.

### On any other server

If they're renting one, they sign up and pay, choose the newest Ubuntu LTS at the size above, and give the provider their public key (the file ending in `.pub`) when it asks. If they need a domain, any registrar will do, and a subdomain of one they have is just as good.

Check the server over SSH first: `uname -sm`, `free -h`, `df -h ~`, and what already listens on ports 80, 443 and 4000 (`sudo ss -ltnp`). If there's only a root login, offer to make an ordinary user with `sudo`, and use that from here on. If `sudo` asks for a password, they type it in their own terminal, not in this chat.

Lumkin listens on `127.0.0.1:4000` and leaves HTTPS to something in front of it. If a web server is already there, add Lumkin to it. If not, Caddy is the least work, because it gets the certificate itself:

```
lumkin.example.com {
	reverse_proxy 127.0.0.1:4000
}
```

On Debian and Ubuntu, `sudo apt-get update && sudo apt-get install -y caddy` is enough. The site goes in `/etc/caddy/Caddyfile`. A fresh one holds only an example for port 80: keep a copy, then replace it. Apply it with `sudo systemctl reload caddy`. Until Lumkin runs, the address answers `502`, which is expected.

For the domain, find the server's public IP address yourself, then tell them exactly what to add where they manage the domain: an `A` record, with the name and the IP address spelled out. Check it with `dig +short lumkin.example.com`, or `nslookup`, until it shows that address. It can take a few minutes. Ports 80 and 443 have to be open on the server, and in the provider's own firewall if it has one.

For a computer at home, a tunnel that gives it a fixed HTTPS address does the same job. So does Tailscale, without making it public.

### On Tailscale

Tailscale joins their devices into a private network, and Lumkin gets an address only that network can open. There's no domain to buy, and no Caddy, DNS record or open port. Check the server as above, then use this instead of the rest of that section.

Tell them what it means before they choose it:

- Every device that opens Lumkin needs Tailscale, signed in and on. That goes for their family's too, and for any computer they connect to Lumkin.
- Chats on Telegram and WhatsApp work without it. Links from Lumkin that open its own page don't.
- Google can't tell Lumkin when a calendar changes, so Lumkin looks for itself. A change can take a few minutes to show up, or up to an hour.
- To stop Google signing them out every week, they publish their Google app, which asks for the address of a home page and a privacy policy. Theirs would be private, and nobody has checked yet that Google accepts that.
- The server's name goes into a public list of certificates for good, so it shouldn't say anything private. The list doesn't let anyone in.

1. They make a Tailscale account if they have none, and install it on the phone and computer they'll use.
2. At https://console.tailscale.com/admin/dns, they turn on MagicDNS and HTTPS certificates.
3. Pick the server's name together. It becomes the address, `https://NAME.TAILNET.ts.net`. Then, as the user who can use `sudo`, install Tailscale and join:

   ```sh
   curl -fsSL https://tailscale.com/install.sh | sh
   sudo tailscale up --hostname=NAME
   ```

   The second command prints a link and waits. They open it and approve the server. Keep `--hostname`, even if the server already has that name: without it, the address changes whenever the server's hostname does, and their passkey stops working.

4. At https://console.tailscale.com/admin/machines, they open the menu at the end of the server's row and choose **Disable key expiry**. **Don't skip this:** otherwise Tailscale signs the server out after 180 days, and Lumkin can't be reached.
5. Point the address at Lumkin. It stays that way after a restart:

   ```sh
   sudo tailscale serve --bg 4000
   ```

   It prints the address, which is what goes in `LUMKIN_URL`. Never use `tailscale funnel`, which makes it public.

When you get to "Open it to them", check the address from a device that has Tailscale on. The first visit can take 20 seconds or more, while the certificate is made. **Never rename the server or remove it from Tailscale to fix a problem:** the passkey belongs to its address.

## 2. Install and start it

Lumkin gets an account of its own, `lumkin`, which can't use `sudo` or Docker. Never add it to the `sudo`, `wheel` or `docker` groups, because every command Lumkin runs would then have full control of the server. Make it once, as the user who can use `sudo`. If there's already an account with that name, stop and find out what it's for.

```sh
set -eu
sudo useradd --create-home --shell /bin/bash lumkin
sudo loginctl enable-linger lumkin
```

`enable-linger` keeps Lumkin running when nobody is signed in.

Lumkin needs `libatomic` and `ip`, which a fresh server may lack. On Debian and Ubuntu: `sudo apt-get update && sudo apt-get install -y libatomic1 iproute2`. On Fedora and its relatives: `sudo dnf install -y libatomic iproute`.

### Let it open sandboxes

Lumkin's commands run in sandboxes, which Ubuntu restricts for programs it doesn't know. This allows it for Lumkin's own sandbox programs and nothing else. Run it on any server, still as the user who can use `sudo`. Where there's no such restriction, it does nothing.

```sh
set -eu
if [ "$(cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns 2>/dev/null)" = 1 ]; then
  sudo tee /etc/apparmor.d/lumkin >/dev/null <<'EOF'
abi <abi/4.0>,
include <tunables/global>

profile lumkin /home/lumkin/.local/share/lumkin/runtime/sealed/** flags=(unconfined) {
  userns,
}
EOF
  sudo apparmor_parser -r /etc/apparmor.d/lumkin
fi
```

If Lumkin keeps its data somewhere else, the path in the rule has to match.

### Install it

**From here on, run every block on the server as `lumkin`**, which you send like this:

```sh
ssh SERVER 'sudo -iu lumkin bash -s' <<'REMOTE'
...the block...
REMOTE
```

First, install it:

```sh
set -eu
case "$(uname -sm)" in
  "Linux x86_64") build=lumkin-linux-x64 ;;
  "Linux aarch64") build=lumkin-linux-arm64 ;;
  *) echo "No build for $(uname -sm)" >&2; exit 1 ;;
esac
from=https://github.com/thomasjiangcy/lumkin/releases/latest/download
work=$(mktemp -d); cd "$work"
curl -fL --no-progress-meter -O "$from/$build" -O "$from/SHA256SUMS"
sha256sum --check --ignore-missing SHA256SUMS
mkdir -p ~/.local/bin ~/.config/systemd/user
install -m 755 "$build" ~/.local/bin/lumkin
cd ~; rm -r "$work"
~/.local/bin/lumkin version
```

The download is 210 to 250 MB. If the checksum doesn't match, stop and tell them.

Check that it can open a sandbox. This downloads about 60 MB and usually takes a few seconds:

```sh
LUMKIN_DATA_DIR=~/.local/share/lumkin ~/.local/bin/lumkin check
```

You want `Sandboxes open on this server.` If you get something else, it says why. Don't go on until it works:

- **Ubuntu blocks them:** the rule above is missing.
- **User namespaces are turned off:** `user.max_user_namespaces` or `kernel.unprivileged_userns_clone` is 0. Find out who set that and why before you change it.
- **There's no `/dev/net/tun`:** try `sudo modprobe tun`. If that fails, the server is probably a container itself, and they need a real or virtual machine.

Then write the service, with their real address in `LUMKIN_URL`, starting with `https://` and with nothing after the domain:

```sh
set -eu
cat > ~/.config/systemd/user/lumkin.service <<'EOF'
[Unit]
Description=Lumkin

[Service]
ExecStart=%h/.local/bin/lumkin serve
Environment=LUMKIN_DATA_DIR=%h/.local/share/lumkin
Environment=LUMKIN_URL=https://lumkin.example.com
Restart=on-failure
OOMPolicy=continue

[Install]
WantedBy=default.target
EOF
export XDG_RUNTIME_DIR=/run/user/$(id -u)
systemctl --user daemon-reload
systemctl --user enable --now lumkin
```

`OOMPolicy=continue` keeps it running when a command it started uses too much memory.

Check it on the server. It takes a few seconds to start, so an error or two before the answer is fine:

```sh
curl -fsS --retry 10 --retry-delay 2 --retry-connrefused http://127.0.0.1:4000/health
```

You want `{"status":"ok"}`. If not, read `sudo journalctl _SYSTEMD_USER_UNIT=lumkin.service -n 50` as the user who can use `sudo`.

When it first starts, Lumkin spends a minute or so making the small Linux system its commands run in. It takes about 1 GB on disk, and needs 2.5 GB free while it's being made. You can go on meanwhile.

## 3. Open it to them

On exe.dev, tell them this lets anyone reach the page, and that Lumkin's own sign-in is what protects it. Once they agree: `ssh exe.dev share set-public NAME`

Now check the real address from somewhere other than the server: `curl -fsS https://THEIR-ADDRESS/health`. Don't go on until it answers `{"status":"ok"}`.

## 4. Make their passkey

Whoever opens the next link first owns this Lumkin. It works once and lasts 15 minutes, so ask whether they're ready before you make it. Run this on the server, as `lumkin`:

```sh
LUMKIN_DATA_DIR=~/.local/share/lumkin LUMKIN_URL=https://THEIR-ADDRESS ~/.local/bin/lumkin init
```

A passkey signs them in with their fingerprint, face or device PIN, so there's no password. Ask which phone or computer they'll use most, and where their passkeys are kept. Best is somewhere that syncs, such as iCloud Keychain, Google or a password manager, because then it works on their other devices and survives a lost phone. If every passkey is lost, only someone who can reach the server can get them back in: the same command with `passkey` instead of `init` prints a new link.

Give them the link and nothing else to do. **Don't open it yourself, not even to check it.** They paste it into Safari or Chrome themselves, because a link clicked in a chat app may open somewhere that can't make passkeys. With an iPhone, Safari and iCloud Keychain are the simplest. On their other devices they sign in at `https://THEIR-ADDRESS/sign-in`. If the passkey isn't on that device, they ask Lumkin to sign them in there, and scan the code it shows.

If it expired, run `init` again. Once someone owns Lumkin, `init` makes no more links.

## 5. Get the first reply

On Lumkin's page they pick ChatGPT or Claude and sign in, or paste an API key. The page takes them through it. If ChatGPT's sign-in ends on a page that won't load, that's expected, so tell them before they start: they copy that page's address and paste it into Lumkin, not into this chat.

Then Lumkin writes to them first. **Once they've seen that, it's set up.** Say so, and stop here if they want to.

## 6. Whatever they want next

They ask Lumkin for these in their own words, and it shows them the steps. Suggest one at a time, and only what they care about:

- **"Connect Telegram."** They make a bot with Telegram's BotFather, which is free and takes a minute. To use it in a group, they first send BotFather `/setprivacy`, pick the bot and choose Disable, and only then add it to the group. Otherwise it only sees messages that mention it.
- **"Connect WhatsApp."** Lumkin needs a WhatsApp number of its own, not theirs. It links as an unofficial app, and WhatsApp can block numbers that do that, so it shouldn't be a number they need.
- **"Connect my calendar"** or **"Connect my email."** This is the longest one, about 15 minutes, because Google wants them to make their own app in Google Cloud. It's free. They shouldn't skip publishing the app: until they do, Google signs them out every week.
- **"Invite someone."** That person gets a Lumkin of their own on the same server. Remind them first who can open what's stored there.
- **"Set up backups."** They need a bucket on any S3-compatible storage, which may cost a little. Lumkin gives them a recovery code: without it, nobody can open the backup, so they keep it somewhere other than the server and out of this chat.

## Leave them with

A short note they can keep, in plain words: the address, where it runs and what it costs, and that any agent can look after it if they say "update Lumkin on my server" or "Lumkin isn't answering". Under that, for the agent:

- How to reach the server, and that Lumkin runs as `lumkin`, which should never get `sudo` or Docker.
- Update: `sudo -iu lumkin .local/bin/lumkin update`. It goes back to the old version if the new one doesn't start.
- Logs: `sudo journalctl _SYSTEMD_USER_UNIT=lumkin.service -n 50`
- Restart: `systemctl --user restart lumkin` as `lumkin`, after `export XDG_RUNTIME_DIR=/run/user/$(id -u)`
- Back up: everything is in `/home/lumkin/.local/share/lumkin`, and nothing copies it elsewhere until they ask Lumkin to set up backups. Say whether they did. `lumkin restore` brings a backup back, with their recovery code.

## If something's wrong

- **`libatomic.so.1: cannot open shared object file`:** install it, as in step 2.
- **Commands or files don't work, or an update fails:** run `lumkin check` as in step 2. "Let it open sandboxes" there has the usual fix.
- **`Failed to connect to bus`:** run `export XDG_RUNTIME_DIR=/run/user/$(id -u)` first, and make sure you're `lumkin`, not root.
- **The address doesn't answer but `/health` on the server does:** the problem is in front of Lumkin, so look at DNS, the proxy, the firewall, or on exe.dev the port (`ssh exe.dev share show NAME`). On Tailscale, check that it's on and signed in on both the device and the server (`tailscale status`), and that `tailscale serve status` shows port 4000.
- **The passkey page refuses, or signing in doesn't stick:** `LUMKIN_URL` must match the address in their browser exactly.
- **Anything else:** the README has every setting: https://raw.githubusercontent.com/thomasjiangcy/lumkin/main/README.md. Where it disagrees with this page about connecting a model, this page is right: ChatGPT and Claude both work. If it looks like a bug, offer to write it up for https://github.com/thomasjiangcy/lumkin/issues, leaving out anything private.
