# Move a Lumkin to an account of its own

**Follow the full text of this page, not a summary of it.** If you can't see the commands for each step, get all of it first: `curl -fsSL https://heylumkin.com/own-account.md`

Lumkin runs commands on its server. Earlier versions of its setup guide had it run as the same user who manages the server, and if that user can use `sudo` or Docker, every one of those commands can take over the whole server. This moves Lumkin to an account called `lumkin` that can't use either. Its address, passkeys, conversations and connections stay the same.

## How to work with them

- **You do the typing**, over SSH if the server is elsewhere.
- **Look before you change anything**, and stop if what you find doesn't match this page. People set servers up in different ways, so where only a name or a folder differs, adapt the commands.
- **Keep secrets out of this chat.** Don't print what's in Lumkin's data folder. The command that shows the service file hides the usual names for keys, but not one inside an address.
- **Never have both copies running.** They would answer the same messages twice, and could break the sign-in to WhatsApp.

## 1. Look

On the server, as the user who can use `sudo`:

```sh
for pid in $(pgrep -x lumkin; pgrep -f 'lumkin serve'); do ps -o user=,pid=,args= -p "$pid"; done | sort -u
id
systemctl --user is-active lumkin
systemctl --user cat lumkin | sed -E 's/((KEY|TOKEN|SECRET|PASSWORD|HEADERS)[A-Z_]*=).*/\1.../'
getent passwd lumkin || echo "no lumkin account yet"
du -sh ~/.local/share/lumkin
df -h /home
find /tmp /var/tmp -maxdepth 1 -user "$USER"
```

If `systemctl --user` can't connect to the bus, run `export XDG_RUNTIME_DIR=/run/user/$(id -u)` first.

- **Nothing to do** if Lumkin already runs as a user that's in none of the `sudo`, `wheel`, `admin` and `docker` groups. Say so and stop.
- **Stop and tell them** if there's already an account named `lumkin`, if Lumkin runs as a system service or in a container, or if there isn't room on the disk for a second copy of the data folder.
- The rest of this page expects the program in `~/.local/bin/lumkin`, the data in `~/.local/share/lumkin` and the service in `~/.config/systemd/user/lumkin.service`. If the service file says otherwise, use what it says.

## 2. Tell them, and ask

Say this briefly, in your own words, and wait for their yes:

- Lumkin will be away for a few minutes, so pick a moment when nobody is waiting for an answer from it.
- Afterwards, Lumkin can't install system packages, use Docker, or open the other user's private files. Its own files all move with it.
- The old copy stays where it is until they've seen that everything works. It takes as much space as the data folder does now.

The last command in step 1 lists what this user left in the temporary folders, and some of it may be Lumkin's work. Show them the names and ask which to keep for Lumkin. You'll move those in step 4.

## 3. Move it

Make the account, as the user who can use `sudo`:

```sh
set -eu
sudo useradd --create-home --shell /bin/bash lumkin
sudo loginctl enable-linger lumkin
```

Stop the old one, and keep it from starting again by itself. Stopping can take a minute, because Lumkin finishes what it can't cut off:

```sh
set -eu
export XDG_RUNTIME_DIR=/run/user/$(id -u)
systemctl --user disable --now lumkin
if pgrep -f 'lumkin serve'; then echo "Lumkin is still running" >&2; exit 1; fi
```

Copy everything over, still as the user who can use `sudo`. The original isn't changed:

```sh
set -eu
new=/home/lumkin
sudo install -d -m 700 -o lumkin -g lumkin "$new/.local" "$new/.local/bin" "$new/.local/share" "$new/.config" "$new/.config/systemd" "$new/.config/systemd/user"
sudo cp -a ~/.local/share/lumkin "$new/.local/share/lumkin"
sudo cp -a ~/.local/bin/lumkin "$new/.local/bin/lumkin"
sudo cp ~/.config/systemd/user/lumkin.service "$new/.config/systemd/user/lumkin.service"
sudo chown -R lumkin:lumkin "$new/.local" "$new/.config"
sudo diff -r ~/.local/share/lumkin "$new/.local/share/lumkin" && echo "the copy matches"
grep -n "$HOME" ~/.config/systemd/user/lumkin.service || echo "the service names no old folder"
```

If the service file names the old home folder, change that to `%h` in the new copy. Nothing else in it has to change.

Start it as `lumkin`. Send this block to `sudo -iu lumkin bash -s`, or to `ssh SERVER 'sudo -iu lumkin bash -s'` from elsewhere:

```sh
set -eu
export XDG_RUNTIME_DIR=/run/user/$(id -u)
systemctl --user daemon-reload
systemctl --user enable --now lumkin
```

## 4. Check it

Change 4000 to the port in the service file, if it names one. Lumkin takes a few seconds to start, so an error or two before the answer is fine:

```sh
curl -fsS --retry 10 --retry-delay 2 --retry-connrefused http://127.0.0.1:4000/health
ps -o user=,args= -p "$(pgrep -f 'lumkin serve')"
sudo -iu lumkin sudo -n true 2>/dev/null && echo "PROBLEM: lumkin can use sudo" || echo "lumkin can't use sudo"
id lumkin
sudo journalctl _SYSTEMD_USER_UNIT=lumkin.service _UID="$(id -u lumkin)" -n 30
```

You want `{"status":"ok"}`, a `lumkin serve` that belongs to `lumkin`, no `sudo`, and no other groups. Then check their real address from somewhere other than the server: `curl -fsS https://THEIR-ADDRESS/health`

If they wanted to keep files from `/tmp`, hand each one over with `sudo chown -R lumkin:lumkin`.

Now ask them to open Lumkin and send it a message, on its page and on whatever else they use, such as Telegram. They shouldn't need to sign in again.

## If it doesn't work

Go back to the old one. Anything said to the new one in the meantime is lost, so tell them first if they've used it.

```sh
set -eu
sudo -iu lumkin bash -c 'export XDG_RUNTIME_DIR=/run/user/$(id -u); systemctl --user disable --now lumkin'
export XDG_RUNTIME_DIR=/run/user/$(id -u)
systemctl --user enable --now lumkin
```

The `lumkin` account now holds a second copy of their data and sign-ins. Once they agree, delete both with `sudo loginctl disable-linger lumkin`, `sudo loginctl terminate-user lumkin` and `sudo userdel --remove lumkin`. That can't be undone, so check first that the old one is running and has everything.

## 5. Afterwards

Tell them, in plain words, that Lumkin now runs under its own account, and leave them this for their agent:

- Never add `lumkin` to the `sudo`, `wheel` or `docker` groups.
- Update: ask Lumkin, or `sudo -iu lumkin .local/bin/lumkin update`
- Logs: `sudo journalctl _SYSTEMD_USER_UNIT=lumkin.service -n 50`
- Restart: `systemctl --user restart lumkin` as `lumkin`, after `export XDG_RUNTIME_DIR=/run/user/$(id -u)`

**The old copy still holds their data and the key to their sign-ins.** After a few days without trouble, offer to delete it: the old `~/.local/share/lumkin`, `~/.local/bin/lumkin` and `~/.config/systemd/user/lumkin.service`. It can't be undone, so check with them first, and check once more that Lumkin runs as `lumkin`.
