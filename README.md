# LEYECO III Online Requisition, Approval & BAC Procurement System

Web-based at installable PWA requisition management system para sa **Leyte III Electric Cooperative, Inc. (LEYECO III)** na tumatakbo nang **100% online** gamit ang **Firebase Authentication**, **Cloud Firestore** (real-time database sync sa lahat ng devices), at **Node.js / Express** server (para sa verification codes at email alerts).

---

## 1. Account Creation, First-Admin Bootstrap, Forgot Password & Login Flow

### A. Unang Pag-setup (Kapag Wala Pang Admin sa Database)
1. Buksan ang **Create Account** page.
2. Awtomatikong tsini-check ng system sa **Cloud Firestore** at server kung may Admin na.
3. Kapag **wala pang Admin**, lalabas ang **`Admin`** option sa **Primary Role** dropdown.
4. Punan ang **Full Name**, **Email**, **Department**, **Gender**, **Primary Role = Admin**, at **Password**.
5. I-verify ang email gamit ang alinman sa dalawa:
   - **Verify with Google** (popup verification), o
   - **Send Code** (6-digit email verification code + **Verify**).
6. I-click ang **Register** -> Gumagamit ang system ng **atomic Firestore transaction** (at server mutex) sa lock document na `system/admin_bootstrap` kaya kahit sabay magbukas ng Create Account ang dalawang user, **isa lang** ang makakapag-claim ng unang **Active Admin** at awtomatikong maba-block at mawawala ang `Admin` option para sa lahat ng susunod na registration.

### B. Pag-create ng Regular Staff / Approver / BAC Account (Kapag May Admin Na)
1. Buksan ang **Create Account** (hindi na makikita ang `Admin` sa Primary Role).
2. I-verify ang email (**Verify with Google** o **6-Digit Email Code**).
3. Piliin ang **Department**, **Gender**, **Primary Role** (`Requestor`, `Department Head`, `Warehouse Head`, `Budget Officer`, `Internal Auditor`, `General Manager`, `Canvasing`, `BAC Secretary`, `BAC Member`, `BAC Member 2`, `BAC Vice-Chairperson`, `BAC Chairperson`), at optional **Secondary Role** (hal. `Department Head` + `BAC Chairperson`).
4. I-click ang **Register** -> Mapupunta ang account sa status na **Pending Approval** sa Firestore at makakatanggap agad ng real-time notification ang **Admin**.
5. Kapag in-approve ng Admin ang account, makakatanggap ng **Account Approved** notification ang user at puwede nang mag-login.

### C. Kapag Pinindot ang "Continue with Google" Nang Hindi Pa Nakakapag-Create ng Account
1. Kapag bagong user pa lang at pinindot agad ang **Continue with Google** sa Sign In, **hindi muna siya direktang makakapasok** sa portal.
2. Awtomatikong bubuksan/ililipat siya ng system sa **Create Account** form, ima-mark na **Verified** ang kanyang Google email, at **awtomatikong mag-a-auto-fill** ang kanyang **Full Name** at **Email** mula sa Google account niya (at awtomatikong magfo-focus sa **Department** field).
3. Lalabas ang abiso na kumpletuhin muna ang kulang na impormasyon sa form (**Department**, **Gender**, **Primary Role**, at optional **Secondary Role**). Ang **Password** ay malinaw na naka-mark bilang **Optional: Link Password** kapag Google-verified — puwedeng iwang blangko o lagyan kung gusto ring mag-login gamit ang email/password.
4. Kapag na-submit na:
   - Kung wala pang Admin at `Admin` ang pinili, agad siyang magiging active Admin sa pamamagitan ng atomic `system/admin_bootstrap` lock.
   - Kung regular staff/approver/BAC, mapupunta muna ang account sa **Pending Approval** at ipapakita ang dedicated **Pending Admin Approval** notice screen. Kapag nag-**Continue with Google** ulit habang pending pa, didiretso siya sa **Pending Admin Approval** screen (hindi na babalik sa Create Account loop).

### D. Forgot Password Flow
1. Sa Sign In page, i-click ang **Forgot Password?**.
2. **Step 1:** Ilagay ang active registered email at i-click ang **Send Reset Code** -> magpapadala ng 6-digit reset code (valid ng 15 minuto).
3. **Step 2:** Ilagay ang **6-Digit Reset Code**, **New Password**, at **Confirm New Password** (may Show/Hide Eye icon) -> i-click ang **Update Password** -> awtomatikong babalik sa **Sign In** page.
   - *Note:* Ang mga naka-**Continue with Google** accounts ay diretsong pumapasok via Google Sign-In at hawak ng sarili nilang Google Account ang password recovery.

### E. Login, Smart Welcome Notifications & Mandatory Signature Security Gate
1. Mag-login gamit ang **Email + Password** o **Continue with Google** (may Show/Hide password icon at Theme toggle sa login page).
2. Nila-log ang bawat login (kasama ang eksaktong petsa, oras, at taon) sa **Login History** sa Firestore at awtomatikong ire-redirect ang user sa tamang portal base sa kanyang role.
3. **Smart Login Notifications (Email + In-App — Iwas Spam):**
   - **First Login:** Magpapadala ng **"Welcome to LEYECO III Requisition System!"** sa Email at In-App notification.
   - **Regular Logins (sa loob ng 30 araw):** Walang welcome notification spam (pero naka-record pa rin ang login date/time/year sa Login History).
   - **Balik-Login pagkatapos ng 1 Buwan (30+ araw na hindi naka-login):** Magpapadala ng **"Welcome back!"** sa Email at In-App notification.
4. **Mandatory Signature Verification (Lahat ng Non-Admin Portals):**
   - **First Login (2-Step Registration):**
     - **Step 1 (Signature):** Pipirma muna ang user sa pad at pipindutin ang **Next** icon.
     - **Step 2 (Confirm Signature):** Kailangang pumirma ulit ang user para kumpirmahing tugma ang dalawang pirma bago ma-submit. Kapag **hindi tugma**, awtomatikong babalik sa **Step 1** para umulit; kapag **tugma**, ise-save ito sa Firestore at bubukas na ang portal.
   - **Mga Susunod na Login (Cross-Device Normalized Matching + Fallback):** Awtomatikong tinitrim ang empty margins at nino-normalize ang aspect ratio/canvas dimensions bago ihambing ang pirma (iwas false rejection sa pagitan ng laptop mouse/touchpad at mobile touch). Kapag paulit-ulit na hindi mag-match sa ibang device (2+ failed attempts), awtomatikong lalabas ang fallback prompt para makapag-submit ng **Signature Change Request** o makipag-ugnayan sa **Admin**.
   - **Smart Signature Activation Notifications (User + Admin — Iwas Spam):**
     - **Unang Activation (First Signature Setup):** Magpapadala ng Email + In-App notification sa **User** (*"Your Account & Signature Are Activated"*) at sa **Admin** (*"Signature Activated"*).
     - **Regular Verifications (sa loob ng 30 araw):** Walang notification spam sa User o Admin (pero naka-record pa rin ang eksaktong petsa, oras, at taon sa Login History).
     - **Balik-Activation pagkatapos ng 30+ Araw:** Magpapadala ng **"Welcome Back — Signature Active Again"** sa **User** at **Admin** (Email + In-App).

---

## 2. Topbar, Profile & Notification Icons (Lahat ng Portals — Online Synced)

### A. Notification Bell
- May real-time red unread counter badge.
- I-hover o i-click para makita ang listahan ng unread alerts; kapag pinindot ang isang notification, diretsong magbubukas ang tamang tab at RF/PO record.
- **Notification Options (Gear Icon):**
  - **Enable Device Alerts:** Pinapagana ang browser/phone/laptop pop-up notifications.
  - **Mark All Read:** Mina-mark lahat ng unread notifications bilang read sa Firestore.
  - **Notification History:** Binubuksan ang buong history ng mga nabasang alerts na may:
    - **Clear History icon** sa kanang gilid kapantay ng *Notification History* title (walang `X` icon; puwedeng lumipat sa ibang tab anumang oras),
    - **Search bar** at **Type Filter** (*Deliveries, Signatures, AOC & Bids, Requisitions, Returned/Warnings, General Info*),
    - Per-item **Open** at **Delete** icon buttons.

### B. Profile Menu (Avatar Pill na may Online Dot)
- **Profile Photo Circle:** I-click para i-view nang malaki ang profile picture (may **Change Photo** at **Delete Photo** buttons), o mag-upload kung wala pa.
- **Camera Icon:** Mag-upload at mag-auto-resize ng profile photo (naka-save online sa Firestore).
- **Identity Badges:** Ipinapakita ang Full Name, Primary Role, Secondary Role (kung meron), at Department.
- **Theme Toggle Icon (Dark / Light / Christmas tuwing December):** Real-time theme switching.
- **Settings Icon (Gear):**
  - **Change Signature** *(Non-Admin)*: Mag-submit ng bagong pirma (at optional bagong pangalan) na may rason -> ipinapakita ang *Old vs New Signature* at real-time na napupunta sa **Admin Signature Registry**.
  - **Button Sound On/Off:** I-on o i-off ang click sound ng mga buttons.
  - **Delete Account:** May in-page confirmation modal (*Accept / Cancel*) na permanenteng nagbubura ng account sa Firebase Auth + Firestore at ibabalik sa Sign In page.
- **Log Out Icon:** Ligtas na nagla-log out sa Firebase Auth + server session at nagki-clear ng local session.

### C. Background Music Menu (Vertical Three Dots Icon `⋮` sa Pinakagilid sa Kanan, Tabi ng Profile)
- Malinis na icon-only **vertical three dots (`⋮`)** sa pinakakanang bahagi ng topbar katabi ng Profile icon sa lahat ng portals (Admin, Requestor, 5 Approvers, at BAC).
- **4 Hiwalay na Music Tabs (Icon-Only Bar):**
  - **Normal Day (`☀️`):** May 5 built-in na pagpipiliang kanta (*Upbeat Pop Groove*, *Sunny Morning Funk*, *Office Lo-Fi Chill*, *Tropical Workday Vibe*, at *Energetic Synth Drive*) na sumusuporta sa Play All, Repeat One, at Shuffle.
  - **Christmas / Holiday (`🎄`):** May 5 built-in na festive holiday songs (*Jingle Bells Pop*, *We Wish You a Merry Christmas*, *Deck the Halls Groove*, *Joy to the World Festive*, at *Winter Wonderland Bells*) na sumusuporta sa Play All, Repeat One, at Shuffle.
  - **My Music (`🎵`):** Mga music/audio files lang na in-add ng user mula sa device (`.mp3`, `.m4a`, `.wav`, `.ogg`, atbp.) ang makikita at tutugtog, may `+ Add Music` button na direktang bumubukas sa Music folder sa desktop at pure single-pick `audio/*` picker sa Android.
  - **Video Audio (`🎬`):** Mga video audio lang na in-add ng user mula sa videos/gallery ng device ang makikita at tutugtog (audio lang ng video), may `+ Add Video Audio` button sa loob—naka-save sa browser IndexedDB.
- **Transport & Playback Mode Controls:** May **Shuffle / Rumble (`🔀`)**, **Prev**, **Play/Pause**, **Next**, at **Repeat One (`🔂` isa lang paulit-ulit) / Play All (`🔁` lahat sunod-sunod)** icons, per-track delete icon, volume slider (`0%–100%`), at mute/unmute icon.

---

## 3. End-to-End Procurement & Approval Workflow

### Step 1: Admin Portal (`Admin Dashboard`)
- **Department & Role Organizer (Lahat ng Admin Cards):** Sa bawat card (*Approvals*, *Users*, *Requisitions*, *Signature Requests*, *History → Login*, at *History → Signatures*), nakalitaw sa isang linya (puwedeng i-scroll pakaliwa at pakanan) ang **4 Departments sa itaas** (`FSD`, `TSD`, `ISD`, `OGM`) na may live count at ang mga **Roles sa ibaba** (*All Roles, Requestor, Dept Head, Warehouse, Budget, Auditor, General Manager, Canvassing, BAC, Admin*) para mabilis at organisadong ma-filter ang mga records.
- **Pending Approvals:** I-approve (puwedeng i-edit ang Primary Role, Secondary Role, at Department) o i-reject ang bagong registered accounts.
- **Active Users:** Tingnan, i-edit ang role/department, i-deactivate, o i-delete ang mga users.
- **Requisition Pipeline:** Live monitoring ng lahat ng requisitions (FM-PUR-05 inspect & print) at status nito.
- **Signature Requests:** Aprubahan o i-reject ang mga pending **Signature Change Requests** (Old vs New side-by-side comparison).
- **History (Unified Tab):** May dalawang tab sa itaas ng card — **Login** sa kaliwa (real-time login at verification logs) at **Signatures** sa kanan (Active signatures lang ang nakalitaw, at may expand/show archive icon sa ibaba ng **Active** kapag may lumang **Archived** signatures ang user).

### Step 2: Requestor Portal (at Self-Service Create Requisition sa Approvers & BAC)
1. Pumunta sa **Create Requisition (FM-PUR-05)**.
2. Punan ang **Department**, **Purpose**, at **Item Lines** (auto-add rows at automatic grand total).
3. **Save as Draft (Firestore + Offline Fallback):** Puwedeng i-click ang **Save Draft** anumang oras para mag-pause sa mahahabang listahan ng items at i-**Resume Draft** o **Delete** sa itaas ng form (naka-sync sa Firestore `/drafts` at may local offline fallback; awtomatikong nabubura kapag na-submit na ang requisition).
4. Pumirma sa **Live Signature Pad** (may real-time *Live View* preview) at i-click ang **Submit**.
5. Awtomatikong bibigyan ng control number (`RF-YYYY-XXXX`), ise-save sa Firestore, at magpapadala ng live notifications sa **Department Head**, **Admin**, **BAC Canvassing**, at **BAC Abstract**.
6. **Tracking & Actions:**
   - Makikita sa **Pending Approval**, **Returned**, **Approved**, **History**, at **Live Tracker** (step-by-step progress bar).
   - **Inspect / Print FM-PUR-05** anumang oras — may compact **Visual Audit Trail / Approval Timeline** (screen-only, hindi nasasama sa print) sa ibaba ng FM-PUR-05 at PO na nagpapakita ng pangalan, role, timestamp, at remarks ng bawat signer (naka-highlight sa pula ang anumang `Returned` o `Disapproved` step).
   - **Revise & Resubmit:** Lalabas lang kapag `Returned` o `Disapproved` ang request — awtomatikong ina-archive sa audit history ang mga naunang approval signatures, kini-clear ang lahat ng lumang pirma, at ibinabalik sa Stage 1 (`Department Head`) para hindi maiwan ang lumang pirma sa binagong items/totals.
   - **Withdraw / Cancel:** May in-page confirmation modal bago ma-cancel (hindi na maibabalik kapag `Cancelled`).

### Step 3: 5-Stage Sequential Approver Flow
Dumadaan ang bawat requisition nang sunod-sunod sa 5 Approver portals (bawat isa ay may live queue badge, FM-PUR-05 preview, Remarks, live signature verification, Approve/Return/Disapprove, History, at sariling Create Requisition tab):
1. **Department Head** -> *Recommending / Dept. Approval*
2. **Warehouse Head** -> *Stockroom Verification* (may editable **Warehouse Inventory** at **Balance for Purchase** per item bago pumirma — awtomatikong nagre-recompute ng purchase total at nagki-clear ng anumang lumang downstream signatures para sariwang ma-evaluate ng Budget Officer, Auditor, at General Manager)
3. **Budget Officer** -> *Funds Availability Certification*
4. **Internal Auditor** -> *Pre-Audit Check*
5. **General Manager** -> *Final Approval*

- **Smart Pending Action Cards & Quick Jump:** Sa itaas ng lahat ng 5 Approver portals (at BAC portals), may clickable summary cards (**Needs Your Signature**, **Returned to You**, at **Approved Today / Signed Today**) na agad nagja-jump o nagfi-filter papunta sa tamang queue.
- **Anti Self-Approval & Dual-Role Routing:** Awtomatikong naka-disable/block ang Approve/Disapprove/Sign kapag ang naka-login na user ang mismong nag-submit ng requisition (`requestorUid === currentUser.uid`, maliban kung Admin override) — parehong pinapairal sa UI, store, at `firestore.rules`. Lahat ng notifications, queue badges, at BAC signatory slot detection ay sabay na tsini-check ang parehong **Primary Role** at **Secondary Role**.
- **Kapag Approved & Signed:** Awtomatikong nalilipat ang stage sa kasunod na Approver, nabubura ang natapos na incoming notification ng pumirma, at nagno-notify sa susunod na Approver, Requestor, at Admin.
- **Kapag Returned / Disapproved:** Ibinabalik sa Requestor na may remarks para mai-edit at mai-resubmit.
- **Pagkatapos pumirma ng General Manager:** Nagiging **`Approved`** ang status at magno-notify agad sa **BAC Canvassing**, **Requestor**, at **Admin**.

### Step 4: BAC Portals (Abstract of Quotations / Bids & Canvassing / Purchase Order)
1. **BAC Abstract of Quotations / Bids:**
   - Awtomatikong may **Abstract No.** at **Canvass Proposal No.** ang bawat requisition.
   - May **3 hanggang 6 Supplier Columns** (`+ Add Supplier` / `- Remove Supplier`), inline editing ng Supplier Name, Address, Unit Price, at Brand na may live auto-save sa Firestore at **Tab / Enter / Shift+Enter / Arrow** keyboard navigation sa mga inline price at brand inputs.
   - **`Auto-Select Lowest Bids`** button (ina-highlight sa green ang pinakamababang responsive bid) o manual click para mag-toggle ng winning bid.
   - **Currency Formatting & Amount in Words (Print View):** Malinis na naka-format ang currency (`₱12,450.00`) at awtomatikong nire-render ang **Amount in Words** (Philippine Peso format) sa ilalim ng Grand Total sa **FM-PUR-05**, **BAC Abstract**, at **Purchase Order (PO)** print views (live ding nag-a-update habang nagta-type ng inline prices).
   - **Floating Print Margin Guard Bar (`Letter`, `A4`, `Legal`):** May sticky non-printed Print/Export bar sa itaas ng FM-PUR-05, BAC Abstract, at PO na may paper-size preview toggles para siguradong hindi napuputol ang 6 BAC signatory slots at pirma sa print/PDF.
   - **6 BAC Signatory Slots** (`Prepared by: BAC Secretary`, `BAC Member 1-3`, `BAC Vice-Chairperson`, `BAC Chairperson`) — awtomatikong dini-detect ang slot at tunay na pangalan ng naka-login na BAC member (parehong **Primary Role** at **Secondary Role**), at naka-block ang self-approval sa sariling requisition maliban kung Admin.
2. **BAC Canvassing / Purchase Order (PO):**
   - Awtomatikong may **`PO-YYYY-XXXX`** number.
   - Awtomatikong kinukuha at minamarkahan (**From BAC Abstract**) ang **Winning Supplier, Unit Prices, Brands, at Prepared By signature** mula sa BAC Abstract, pati na ang mga pirma ng **Budget Officer, Auditor, at General Manager** mula sa FM-PUR-05.
   - **BAC Abstract Drift Guard:** Kapag binago inline sa PO ang Supplier, Unit Price, Brand, o nagdagdag ng line item na iba sa BAC Abstract, awtomatikong lalabas ang **"Modified from Abstract"** warning badge (ipinapakita ang Abstract Total vs. PO Total) at isang click na **"Re-sync from Abstract"** button para hindi mag-drift ang totals nang tahimik (screen-only at hindi naka-print).
   - Inline editable ang Supplier, Date, Source of Fund, Conforme, Delivery Place, Unit Prices, Brand, at may `+ Add Line` / `- Remove Line` para sa extra items (auto-save sa Firestore).
   - May **Prepared By Live Signature Pad** (at modal sign, may self-approval guard), **Signed PO History**, **Inspect FM-PUR-05**, at print-ready Purchase Order layout.
   - Kapag pinirmahan ng BAC ang Abstract o Purchase Order, awtomatikong nadi-dismiss ang pending BAC queue alert at nagno-notify sa **Requestor** at **Admin**.
3. **Skeleton Loaders & Friendly Empty States (Lahat ng Portals):**
   - Gumagamit ng subtle **skeleton shimmers** habang naglo-load ang initial Firestore fetch, at malinaw na **friendly empty states** (hal. *"All caught up! No pending requisitions for your role right now."*) kapag walang pending sa queue.

---

## 4. Firestore Security Rules (`firestore.rules` — Naka-Deploy na sa Database)

Naka-deploy at naka-validate na via ESLint ang **`firestore.rules`** para sa lahat ng **14 active collections** (naka-sync sa `firebase-blueprint.json` at default-deny sa lahat ng iba pang paths):

- **`system/admin_bootstrap` at `system_meta/admin_status`:** Public single-doc `get` lang (walang PII, walang `list`) para ma-check ng Create Account page kung may Admin na. Atomic lock (`existsAfter` / `getAfter`) ang nagpapahintulot ng `role == 'Admin'` sa pinakaunang bootstrap account lang.
- **`admins/{uid}`:** Trusted administrator allowlist; immutable pagkatapos ma-create at hindi puwedeng i-delete ng Admin ang sarili niyang record.
- **`users/{uid}`:** Strict PII isolation (owner o Admin lang). Regular registrations ay kailangang magsimula bilang `pending` at hindi puwedeng mag-self-assign ng `Admin` o baguhin ang sariling `role`, `secondaryRole`, o `status`.
- **`approver_profiles/{profileId}` at `user_signatures/{uid}`:** Restricted sa active staff/role match (`approver_profiles`) at strict owner/Admin PII isolation (`user_signatures`).
- **`requisitions/{reqId}`:** Enforces **anti-self-approval sa database level** (`existing().ownerUid != request.auth.uid`), dual-role checks (`role` + `secondaryRole`), revise & resubmit ng `Returned`/`Disapproved` requests, at terminal-state lock para sa `Completed` at `Cancelled`.
- **`bac_abstracts/{abstractId}` at `purchase_orders/{poId}`:** Dual-role BAC checks (`isBacCommitteeStaff()` / `matchesApproverRoleKey('BAC Secretary')`), **terminal-state lock** kapag `Completed`, at **anti-self-approval** kapag `reqOwnerUid == request.auth.uid` (hindi puwedeng mag-sign/award/issue PO sa sariling requisition maliban kung Admin).
- **`signature_change_requests/{requestId}` at `signature_history/{historyId}`:** Owner- o Admin-scoped lang; immutable audit history ang `signature_history` (Admin lang ang puwedeng mag-archive).
- **`notifications/{notifId}`:** Owner/recipient-scoped reads, mark-as-read updates, at deletes (tinitingnan ang `targetUid`, `createdByUid`, `'All'`, at `targetRole` laban sa parehong `role` at `secondaryRole`), plus Admin access.
- **`login_history/{eventId}`:** Immutable owner- o Admin-scoped audit log (`allow update: if false`).
- **`drafts/{draftId}`:** Owner-scoped CRUD para sa mga saved FM-PUR-05 requisition drafts bago pirmahan at i-submit (na may array item map guard at bounded size limits).

> *Paalala: Laging i-review at i-test ang `firestore.rules` sa Firebase Console tuwing may bagong role o workflow na idadagdag bago ito gamitin sa mas malawak na deployment.*

