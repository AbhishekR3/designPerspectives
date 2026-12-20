/**
 * The lists of file types behind opening files on this computer (Wave 16b, SEC-03): what opens, what never opens (by
 * group, with the reason), the source types "Open in your editor" offers, and the text types BMO may read for one run.
 * Pure: no Node or DOM imports, so the server (core/openTypes.ts) and the UI both use it. Lower-case extensions without
 * the dot.
 */

/** What a file on this computer may open as, built in (the owner's list, SEC-03). */
export const OPEN_BUILT_IN: readonly string[] = ["pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "csv", "txt", "md", "rtf", "png", "jpg", "jpeg", "gif", "webp"];

/**
 * What dp never opens, by group: the reason a group is there is the sentence a refusal gives. The list cannot be changed
 * by a project or a person: it is the line between "a document opens in its app" and "something runs".
 */
export const NEVER_GROUPS: readonly { why: string; exts: string }[] = [
  {
    // Opening one starts it, installs it, or loads it into a program or the system.
    why: "programs, installers, packages, libraries and plug-ins start or install a program",
    exts: `app exe com msi msix msixbundle msp mst appx appxbundle application appref-ms gadget pif scr cpl msc
      dmg pkg mpkg xip deb rpm apk aab xapk ipa appimage snap flatpak flatpakref flatpakrepo run bin elf out
      jar war ear jnlp class dex xap xbap air swf dll so dylib sys drv ocx ko o efi
      prefpane kext dext systemextension bundle plugin framework appex xpc osax qlgenerator mdimporter saver wdgt component
      xpi crx vsix oxt nupkg whl egg gem safariextz alfredworkflow popclipext mailbundle
      mobileconfig mobileprovision provisionprofile reg inf ins isp ovpn tblk appinstaller diagcab ppkg wsb service caction
      plasmoid ipsw`,
  },
  {
    // A script is a program in text: the app a system opens it with may well run it (a terminal, a script launcher).
    why: "scripts are programs: the app that opens one may run it",
    exts: `sh bash zsh fish csh tcsh ksh ash dash command tool py pyc pyo pyw pyz pyzw rb rbw pl pm cgi php phar phtml
      js mjs cjs jse jsx jsxbin vbs vbe vb wsf wsh wsc ws sct ps1 ps1xml ps2 psc1 psd1 psm1 pssc cdxml bat cmd btm
      applescript scpt scptd osa lua tcl tk exp awk sed ps eps msh msh1 msh2 mshxml msh1xml msh2xml ps2xml ahk au3`,
  },
  {
    // A shortcut or a settings file opens or runs something else (an app, a command, a web address).
    why: "shortcuts and settings files open or run something else",
    exts: `desktop directory lnk url website webloc inetloc fileloc afploc ftploc mailloc newsloc vncloc atloc smbloc
      terminal workflow wflow action shortcut scf library-ms searchconnector-ms settingcontent-ms glk xnk rdp ica vnc
      theme themepack deskthemepack`,
  },
  {
    // Web pages and markup that a browser or viewer shows can run script (SVG and XML included).
    why: "web pages and markup can run script when they are shown",
    exts: "html htm xhtml xht shtml shtm mht mhtml maff hta htc svg svgz xml xsl xslt webarchive chm hlp jsp asp aspx",
  },
  {
    // Office files that carry macros, add-ins, databases with code, and the query and link files that fetch data or run
    // commands when a spreadsheet opens them: opening one can run that code.
    why: "macro-enabled Office files, add-ins and query files can run macros or commands",
    exts: `xlsm xltm xlam xlsb xla xll xlm docm dotm pptm potm ppsm ppam ppa sldm vsdm vssm vstm
      mdb accdb accde mde ade adp mda mam maq mar mas mat mav maw one onepkg pub vsto wll iqy slk dqy oqy rqy odc`,
  },
  {
    // An archive or a disk image unpacks or mounts other files, which may be programs.
    why: "archives and disk images unpack or mount other files, which may be programs",
    exts: "zip rar 7z tar gz tgz bz2 tbz tbz2 xz txz zst lz lzma cab arj lzh z cpio xar sit sitx ace wim iso img vhd vhdx vmdk qcow2 ova toast sparseimage sparsebundle cdr",
  },
  {
    // Opening a certificate or a keychain adds it to the system's store of trusted keys.
    why: "certificates and keychains are added to the system's trusted keys when they are opened",
    exts: "cer crt der pem p7b p7c p7r p12 pfx spc crl keychain keychain-db",
  },
];

/** The words of a list written as one text (space-separated, over several lines). */
export const words = (s: string): string[] => s.trim().split(/\s+/);

const NEVER_WHY = new Map<string, string>(NEVER_GROUPS.flatMap((g) => words(g.exts).map((e) => [e, g.why] as const)));

/** Every extension dp never opens, sorted. */
export const NEVER_OPEN: readonly string[] = [...NEVER_WHY.keys()].sort();

/**
 * The code files "Open in your editor" offers (item 14): compiled-language source and data files, which a text editor
 * shows as text. No script (a terminal or launcher could run one) and no markup (a browser could run its script).
 */
export const SOURCE_TEXT: readonly string[] = words(`ts tsx mts cts java go rs c h cc cpp cxx hh hpp hxx mm cs fs swift kt scala dart zig
  sql css scss sass less md markdown rst txt log diff patch
  json jsonc json5 yaml yml toml ini cfg conf properties csv tsv proto graphql gql thrift avsc tf hcl prisma`);

/** The text files BMO reads from this computer when the person picks one for one run (Wave 16b, item 10). */
export const PICK_TEXT: readonly string[] = ["txt", "md", "csv", "json"];

/** What an added open type must be (the Roles tab checks it as the server does): 1 to 16 lower-case letters and digits, no dot. */
export const OPEN_TYPE_RE = /^[a-z0-9]{1,16}$/;

/** The extension of the last part of a path: after its last dot, lower case ("" for "Makefile", ".env" or "x."). */
export function extOf(p: string): string {
  const base = p.split(/[\\/]/).pop() ?? "";
  const dot = base.lastIndexOf(".");
  if (dot <= 0 || dot === base.length - 1) return "";
  return base.slice(dot + 1).toLowerCase();
}

/** Why files with extension `ext` are never opened (a sentence), or null. */
export function neverReason(ext: string): string | null {
  const why = NEVER_WHY.get(ext.toLowerCase());
  return why ? `dp never opens .${ext.toLowerCase()} files: ${why}.` : null;
}
