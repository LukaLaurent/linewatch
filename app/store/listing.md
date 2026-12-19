# Linewatch on the Microsoft Store

Everything to paste into Partner Center. Images are in `data\store\listing\`.

## 1. Product identity

Reserve the name "Linewatch", then open Product management, Product identity. Check the three values against `app\store\identity.json` (the publisher is the same as Hindreel and Hemfold, only the name may differ):

| Partner Center | identity.json |
|---|---|
| Package/Identity/Name | `name` |
| Package/Identity/Publisher | `publisher` |
| Package/Properties/PublisherDisplayName | `publisherDisplayName` |

If anything changed, edit identity.json and build again:

```
powershell -ExecutionPolicy Bypass -File app\store\build-store.ps1
```

Upload `data\store\Linewatch-<version>.msix` in Packages. Leave it unsigned: the Store signs it.

## 2. Pricing and availability

- Price: Free
- Markets: all
- Visibility: Private audience first for a test install, then Public

## 3. Properties

- Category: Utilities & tools. Subcategory: none
- Privacy policy: https://novafox.fr/privacy/
- Website: https://novafox.fr/apps/linewatch/
- Support contact: https://novafox.fr/contact/
- System requirements: Windows 10 version 2004 or later, 64 bit, a network card. Microsoft Edge WebView2 (built into Windows 11)
- Product declarations: none of the boxes apply

## 4. Age ratings

Answer the questionnaire like this. Expected result: 3+ / Everyone.

- Category: Utility, productivity, communication or other
- Does the app let users interact or exchange content: No
- Does the app share the user's location: No
- Does the app allow digital purchases: No
- Is the app a web browser or search engine: No
- Does the app show unrestricted internet content: No

## 5. Store listing, English (United States)

**Description**

Your internet keeps cutting out and nobody can tell you why? Linewatch watches your connection all day and tells you where the problem is: your cable, your network card, your router, your Wi-Fi or your provider.

Each drop becomes an incident with a clear answer in plain words: what happened, why Linewatch thinks so, and what you can do about it. A damaged cable pair, a router that restarted, a provider outage or a power saving option that puts your card to sleep: you see it at a glance.

The Health tab checks your cards, drivers, cable and settings. One click on Recommended setup turns off everything that can put your card to sleep or cut it.

History shows the last 30 days at a glance, and a report is ready to send to your provider. Everything stays on your PC.

Free, no account, no ads.

**What's new in this version**

First Microsoft Store version. Change your network card settings from the app, with a one click recommended setup.

**Product features**

- Watches your connection all day, from the cable to your provider
- Tells you why each drop happened, in plain words
- Spots a damaged cable pair when the link falls from 1 Gbps to 100 Mbps
- Health checks for drivers, energy saving and settings known to cause drops
- Recommended setup turns off card power saving in one click
- Change any network card setting from the app
- The last 30 days at a glance, and a report to send to your provider
- Clear incidents, or delete them after a few days
- Starts with Windows if you want, waits quietly in the tray
- English and French, light, dark or system theme

**Screenshots**: `screenshot-1.png` to `screenshot-4.png` (1600 x 900)

**Store logo (1:1)**: `store-logo-300.png`

**Short description**: Watches your network all day and tells you why it drops: cable, card, router, Wi-Fi or provider.

**Search terms**: internet drops, network monitor, connection, ping, wifi, ethernet, cable

**Copyright**: © 2026 NovaFox

## 6. Store listing, French (France)

**Description**

Votre connexion coupe sans arrêt et personne ne sait vous dire pourquoi ? Linewatch surveille votre connexion toute la journée et vous dit où est le problème : votre câble, votre carte réseau, votre box, votre Wi-Fi ou votre opérateur.

Chaque coupure devient un incident avec une réponse claire : ce qui s'est passé, pourquoi Linewatch le pense, et ce que vous pouvez faire. Une paire du câble abîmée, une box qui a redémarré, une panne chez l'opérateur ou une option d'économie d'énergie qui endort votre carte : vous le voyez d'un coup d'œil.

L'onglet Santé vérifie vos cartes, pilotes, câble et réglages. Un clic sur Réglage conseillé désactive tout ce qui peut mettre votre carte en veille ou la couper.

L'historique montre les 30 derniers jours d'un coup d'œil, et un rapport est prêt à envoyer à votre opérateur. Tout reste sur votre PC.

Gratuit, sans compte, sans publicité.

**Nouveautés de cette version**

Première version sur le Microsoft Store. Modifiez les réglages de votre carte réseau depuis l'appli, avec un réglage conseillé en un clic.

**Fonctionnalités**

- Surveille votre connexion toute la journée, du câble à l'opérateur
- Vous dit pourquoi chaque coupure est arrivée, en mots simples
- Repère une paire du câble abîmée quand le lien passe de 1 Gbit/s à 100 Mbit/s
- Bilan des pilotes, de l'économie d'énergie et des réglages connus pour faire couper
- Le réglage conseillé désactive l'économie d'énergie de la carte en un clic
- Modifiez n'importe quel réglage de la carte réseau depuis l'appli
- Les 30 derniers jours d'un coup d'œil, et un rapport à envoyer à votre opérateur
- Effacez les incidents, ou supprimez-les après quelques jours
- Démarre avec Windows si vous voulez, attend discrètement dans la zone de notification
- Anglais et français, thème clair, sombre ou système

**Captures d'écran** : `screenshot-fr-1.png` à `screenshot-fr-4.png`

**Description courte** : Surveille votre réseau toute la journée et vous dit pourquoi il coupe : câble, carte, box, Wi-Fi ou opérateur.

**Mots clés** : coupure internet, connexion, réseau, ping, wifi, ethernet, câble

## 7. Submission options, Notes for certification

Paste this in "Notes for certification":

Linewatch is a desktop (Win32) app packaged as MSIX. Linewatch.exe starts the bundled Node.js runtime (signed by the OpenJS Foundation, MIT license), which serves the interface on 127.0.0.1 only and shows it in a WebView2 window. To test: start Linewatch. The Live tab shows the connection from this PC to the router, the internet and DNS. Unplug the network cable or turn Wi-Fi off for 10 seconds, then reconnect: an incident appears in the Incidents tab with its likely cause. The Health tab lists checks for the network cards; each card has Card settings and Recommended setup buttons. Applying a change shows a Windows permission prompt (UAC), changes the card's advanced properties and restarts the card, so the connection drops for a few seconds. Network use: small pings to the router and to 8.8.8.8, 9.9.9.9 and 1.1.1.1, DNS lookups, and after a cut a request to api.ipify.org for the public IP (can be turned off in Settings). The About page has a button that opens novafox.fr. Start with Windows uses the windows.startupTask extension and is off by default.

**Restricted capability justification (runFullTrust)**: Linewatch is a Win32 desktop app. It needs full trust to read network adapter state, statistics and Windows event logs, to send pings, and to run its local interface with the bundled Node.js runtime.

**Restricted capability justification (allowElevation)**: Only when the user clicks Apply in Card settings or Recommended setup, Linewatch runs one PowerShell script with administrator rights (Windows shows a UAC prompt) to change the network card's advanced properties and power management. Nothing is elevated otherwise.
