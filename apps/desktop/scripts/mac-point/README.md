# Pointing at another program, tried by a person

About three minutes with the person at the Mac. The app is the real one, packed once more under the name "exxperts pointing
try 2", so that neither the system's Accessibility list nor a link takes it for the installed app. It has its own data in the
folder you name, puts nothing in the Keychain and looks for no update. Its three rooms are made up, and a scripted AI on this
computer answers.

    cd apps/desktop
    npm run package
    node scripts/mac-point/point.mjs pack <new folder>      # opens nothing, asks for nothing
    node scripts/mac-point/point.mjs start <that folder>    # with the person there

`start` closes a copy that an earlier try beside it left open, opens the app with a door on the screen, and after a few seconds
`page.html` in the person's browser. The page says every step and holds what to point at: a table, a chart, a message and a
password field, all made up. Its last button ends the app. The person alone allows the helper in System Settings, and takes it
out again afterwards, with the minus button.

`ARRIVED` says after each question which of the page's things came along. The words themselves are written down nowhere. Right
is `table` and `picture` true and `password` false in `found.json`. A file named `stop` in the folder ends it too.
