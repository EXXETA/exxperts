/** How a page offers its way out, which it shows to whoever is signed in there. No imports. */

const WORDS = [
	String.raw`(?:sign|log)[ -]?(?:out|off)`,
	"ausloggen", "abmelden",
	"se déconnecter", "déconnexion", "me déconnecter",
	"disconnetti(?:ti)?", "esci",
	"cerrar (?:la )?sesión",
	"uitloggen", "log uit",
	"(?:terminar|encerrar) (?:a )?sessão", "sair da conta",
	"wyloguj(?: się)?", "wylogowanie",
	"logga ut", "logg ut", "log ud",
	"kirjaudu ulos",
	"odhlásit(?: se)?", "odhlásiť(?: sa)?", "odhlášení",
	"çıkış yap", "oturumu kapat",
	"kijelentkezés",
	"deconectare", "deconectează-te",
	"αποσύνδεση",
	"выйти из (?:аккаунта|системы|профиля|уч[её]тной записи)", "вийти з (?:акаунта|облікового запису|системи)",
].join("|");
/** Too common a word by itself, "Afmelden" for a newsletter or "Sair" of a list, so only where it is all a button says. */
const ALONE = "afmelden|sair|выйти|выход|вийти|вихід|çıkış|kilépés|έξοδος|salir";
/** These write no spaces between words. */
const UNSPACED = "ログアウト|サインアウト|退出登录|退出登錄|退出账号|登出|注销|로그아웃";

/** Anywhere in a page's text. One that only says so gets more questions, never fewer. */
export const SAYS_SIGN_OUT = new RegExp(String.raw`(?<![\p{L}\p{N}])(?:${WORDS})(?![\p{L}\p{N}])|"(?:${ALONE})"|${UNSPACED}`, "iu");
/** A button or link that begins with it. An article on how to sign out has none, so this one may be remembered of the site. */
const PRESSED = new RegExp(String.raw`^\s*- '?(?:link|button|menuitem) "(?:(?:${WORDS})(?![\p{L}\p{N}])|(?:${ALONE})"|(?:${UNSPACED}))`, "imu");
export const offersSignOut = (text: string): boolean => PRESSED.test(text);
