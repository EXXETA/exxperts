#!/bin/bash
# The very first start of the rooms' Linux computer (../linux-store.ts), from
# memory: it puts the system on the empty disk, adds the packages that came with
# it, and says so. Every room's own disk is a copy of that one.
# It has no network, and needs none.
set -e
trap 'echo "EXXPERTS-FAILED line $LINENO"; sleep infinity' ERR
export PATH=/usr/sbin:/usr/bin:/sbin:/bin LC_ALL=C.UTF-8 DEBIAN_FRONTEND=noninteractive HOME=/root
mount -t proc proc /proc
mount -t sysfs sys /sys
mount -t devtmpfs dev /dev 2>/dev/null || true
echo "EXXPERTS-STEP disk"
mkfs.ext4 -q -F -m 0 -L exxperts /dev/vda
mount -o noatime /dev/vda /mnt
echo "EXXPERTS-STEP system"
cp -ax --no-preserve=timestamps / /mnt 2>/dev/null || cp -ax / /mnt
rm -rf /mnt/exxperts /mnt/init
mkdir -p /mnt/proc /mnt/sys /mnt/dev /mnt/run /mnt/tmp /mnt/usr/lib/exxperts
# All the disk keeps of the app is the way to it: the programs that run a room's
# commands come from the app at each start (start.sh), so a newer app brings its own.
cat > /mnt/usr/lib/exxperts/init <<'INIT'
#!/bin/bash
mount -t tmpfs -o mode=755 run /run
mkdir -p /run/exxperts/app
mount -t virtiofs app /run/exxperts/app
exec /bin/bash /run/exxperts/app/start.sh
INIT
chmod 755 /mnt/usr/lib/exxperts/init
mount --bind /dev /mnt/dev
mount -t proc proc /mnt/proc
mkdir -p /mnt/exxperts
mount --bind /exxperts /mnt/exxperts
# No service of a package starts here, and no unpack waits for the disk one file at a time.
printf '#!/bin/sh\nexit 101\n' > /mnt/usr/sbin/policy-rc.d
chmod 755 /mnt/usr/sbin/policy-rc.d
echo force-unsafe-io > /mnt/etc/dpkg/dpkg.cfg.d/exxperts
cat > /mnt/etc/apt/apt.conf.d/90exxperts <<'APT'
APT::Install-Recommends "false";
APT::Sandbox::User "root";
Acquire::Languages "none";
Acquire::Retries "2";
APT
echo "EXXPERTS-STEP packages"
# A package that needs another one whole before it can be unpacked gets its turn in the next round.
for round in 1 2 3 4; do
	if chroot /mnt dpkg --install --skip-same-version /exxperts/packages/*.deb < /dev/null > /mnt/tmp/packages 2>&1; then break; fi
	[ "$round" -lt 4 ] || { tail -20 /mnt/tmp/packages; false; }
done
# A round passes over what an earlier one unpacked and could not finish.
chroot /mnt dpkg --configure --pending < /dev/null > /mnt/tmp/packages 2>&1 || { tail -20 /mnt/tmp/packages; false; }
rm /mnt/tmp/packages
[ -z "$(chroot /mnt dpkg --audit)" ]
chroot /mnt apt-get check -q
umount /mnt/exxperts
rmdir /mnt/exxperts
printf 'exxperts\n' > /mnt/etc/hostname
printf '127.0.0.1 localhost exxperts\n' > /mnt/etc/hosts
: > /mnt/etc/resolv.conf
# A room's computer is the room's own, so pip installs into it as anywhere.
printf '[global]\nbreak-system-packages = true\nroot-user-action = ignore\ndisable-pip-version-check = true\n' > /mnt/etc/pip.conf
umount /mnt/proc /mnt/dev
umount /mnt
sync
# The app turns the computer off when it reads this (../linux-store.ts).
echo "EXXPERTS-READY"
sleep infinity
