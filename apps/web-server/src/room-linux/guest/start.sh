#!/bin/bash
# The first program of a room's Linux computer: it makes the places every
# program expects, starts the program that runs the room's commands, and takes in
# what they leave behind. When that program ends, the computer goes off.
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin LC_ALL=C.UTF-8 HOME=/root
mount -t proc proc /proc
mount -t sysfs sys /sys
mount -t devtmpfs dev /dev 2>/dev/null
mount -o remount,rw,noatime /
mkdir -p /dev/pts /dev/shm
mount -t devpts devpts /dev/pts
mount -t tmpfs -o mode=1777 shm /dev/shm
mkdir -p /run/lock
ln -sfn /proc/self/fd /dev/fd
echo exxperts > /proc/sys/kernel/hostname
find /tmp -mindepth 1 -delete 2>/dev/null
python3 /run/exxperts/app/room-agent.py &
agent=$!
# Every orphan ends up here, and is taken in by the wait.
while kill -0 "$agent" 2>/dev/null; do wait -n 2>/dev/null; done
sync
echo o > /proc/sysrq-trigger
sleep infinity
