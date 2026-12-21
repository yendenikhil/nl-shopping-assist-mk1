# Shopping Assist NL

A household grocery assistant for the Netherlands: it keeps a running shopping list, compares prices across supermarket chains, and splits the list into one list per store for each shopping run.

## Installation

**Installation**:
One running copy of the app, with its own **Catalogue** and **Stores**, used by one or more **Households**.
_Avoid_: Instance, server, deployment

**Household**:
The people who share one **List**, its **Trips** and their own **Match** decisions. Each **Member** belongs to exactly one; a Household never sees another's.
_Avoid_: Family, account, user, tenant

**Member**:
A person who signs in to an **Installation**, belonging to exactly one **Household**.
_Avoid_: User, account

**Owner**:
A **Member** who runs the **Installation**: decides which **Stores** are **Allowed**, and which **Households** and **Members** it has.
_Avoid_: Admin, operator

**Setup code**:
The one-time code an **Installation** writes to its container log at every start until it has an **Owner**. The setup page asks for it before making the first Owner and their **Household**, so whoever finds a fresh install first cannot take it.
_Avoid_: Setup password, install key

**Invitation**:
A link that lets one person become a **Member** of a given **Household**: one that already exists, or a new one an **Owner** has made. It is made by an Owner or by a Member of that Household.
_Avoid_: Invite code, sign-up link

**Reset link**:
A link that lets one **Member** choose a new password, made by an **Owner** or, for an Owner, by a command in the container. It works once, for 24 hours, and using it ends the Member's other sign-ins.
_Avoid_: Recovery code, forgot-password e-mail

**Getting started card**:
The card at the top of the **List** after setup or joining: how each Store a **Household** uses is filling, a short checklist, and for a **Member** who joined a first line. Hiding it is per Member; it is also under More.
_Avoid_: Onboarding, wizard

**Fill state**:
How one **Store**'s Listings are coming in on the **Getting started card**: _filling_ (the first **Catalogue refresh** is running; the card says about how many minutes are left), _ready_ (its Listings are in), _no answer_ (the Store could not be reached; the app tries again later) or _refused_ (a **Block**). Jumbo is _learning_ instead: it is never read in full.
_Avoid_: Progress, sync status

**Activity**:
The **Household**'s record of every change its **Members** made to its data: who, what and when. The **Installation**'s own record, of what **Owners** did, is its **Installation activity**.
_Avoid_: Log, audit trail, history

## List

**List**:
The **Household**'s single, lasting list of the things it buys: Items stay on it after they are bought, ready to be Picked again.
_Avoid_: Basket, cart

**Item**:
One entry on the List: the household's preferred Product for something it buys (with an optional fallback Product) or a Store brand item, plus a quantity.
_Avoid_: Entry, line

**Picked**:
An Item marked to go onto the Trip at the next Validation; Validation adds it to the open Trip and the mark clears. A newly added Item is Picked.
_Avoid_: Needed, selected, checked

**Store brand item**:
An Item for a chain's own-label product; it is tied to that Store and never compared.
_Avoid_: Private label item, house brand

**Watch**:
Every Product of an Item on the List (chosen or fallback), Picked or not, is watched: an Offer on it triggers an alert. There is no separate marker.
_Avoid_: Favourite, subscription

## Catalogue

**Store**:
A supermarket chain in scope (AH, Jumbo, Dirk, Vomar).
_Avoid_: Shop, retailer, supermarket

**Allowed**:
Said of a **Store** the **Owner** lets the **Installation** ask. A lasting **Block** takes it away until an Owner allows the Store again. A **Withdrawn** Store cannot be allowed.
_Avoid_: Enabled, active, on

**Withdrawn**:
Said of a **Store** whose **Connector** the app no longer ships because the Store objected. No **Installation** may ask it; its data is kept in case it agrees and comes back.
_Avoid_: Removed, dropped, deprecated

**Stopped**:
Said of a **Store** the **Installation** no longer asks, whatever the **Household** chose: a **Block** that lasts, the **Owner** no longer **Allowing** it, a **Withdrawn** Store, or one no **Household** uses. Settings and the **Getting started card** say why.
_Avoid_: Disabled, paused, off

**Notice**:
An entry in `notices.json`, the file at the root of `main` that every **Installation** reads once a day. It can say a **Connector** is broken for everyone, with the issue and the version that fixes it, or **Withdraw** a **Store**. Settings shows the Notices about the **Stores** an Installation has.
_Avoid_: Announcement, alert, banner

**Chosen**:
Said of an **Allowed** **Store** a **Household** compares and shops at. To that Household, a Store it has not chosen is not there.
_Avoid_: Selected, enabled, my store

**Home branch**:
The one physical branch of a Store whose prices apply to a **Household**.
_Avoid_: Location, outlet

**Product**:
One exact variant of a branded good (brand, type, attributes, pack size) that may be sold by several Stores.
_Avoid_: Article, SKU

**Listing**:
A Product as one Store sells it, with that Store's current price.
_Avoid_: Offer (that means something else), store product

**Retired Listing**:
A Listing kept from a hand-entered price only because an Item or a Trip still refers to it: it has no price and is never sold, matched or searched.
_Avoid_: Placeholder, hidden Listing

**Match**:
The link asserting that Listings at different Stores are the same Product. One made automatically is shared by the **Installation**; one a **Household** confirms, rejects or makes is its own, and overrides the automatic one for it alone.
_Avoid_: Mapping, equivalence

**Household pair**:
A **Household**'s own stored decision about two Listings, each named by its **Store** and the Store's own id: "same" or "not same". Its **Match** decisions are read from its pairs, so another Household never sees them.
_Avoid_: Override, link row

**Pack size**:
The amount of a Product in one purchasable unit, e.g. 250 g or 6 × 1.5 L.
_Avoid_: Size, volume

**Unit price**:
A Listing's price normalised per kg, per L, or per piece, so Listings with different Pack sizes can be compared.
_Avoid_: Kilo price, base price

## Prices

**Offer**:
A temporary price reduction on a Listing, such as a straight discount, "1+1 gratis", or "2e halve prijs".
_Avoid_: Deal, promotion, bonus, aanbieding

**Offer folder**:
A Store's published set of all Offers running this week (AH's Bonus folder, Dirk's and Jumbo's weekly folders: the Stores' own names), whatever the household buys.
_Avoid_: flyer, leaflet

**Effective price**:
What the household would actually pay for an Item's quantity at a Store, with any Offer applied.
_Avoid_: Net price, final price

**Price check**:
Fetching current prices and Offers from the Stores for the List's Items. Validation starts with one; the List and the Trip each have a button for one.
_Avoid_: Live refresh, recheck

**Price history**:
The recorded series of a Listing's prices over time.

**Usual price**:
What one item of a Listing normally costs, judged from its recent Price history; an option is On Offer when it costs clearly less.
_Avoid_: Normal price, average price

**On Offer**:
The status a price comparison, on the List or on the Trip, gives an option whose Effective price for the Item's quantity is clearly below its Usual price (at least 5%), whether or not an Offer is known; otherwise the option is at the Usual price. An Offer alone does not make it On Offer.
_Avoid_: Deal, on sale

## Shopping

**Trip**:
One shopping run: the Items Validation added to it, each assigned to a Store. Only one Trip is open at a time; a new one starts once it is closed.
_Avoid_: Run, order

**Validation**:
Adding the Picked Items to the open Trip (starting one if none is open) and reviewing each one's best option, accepting or rejecting it. Taking a Suggestion on the List validates that one Item.
_Avoid_: Checkout, confirmation

**Store list**:
The part of a Trip to be bought at one Store, ticked off in the shop.
_Avoid_: Sub-list, shop list

**Suggestion**:
A proposal, on the List or during Validation, to buy an Item another way that saves money: an Upsize suggestion or a Multi-buy suggestion. Accepted for one Trip only, or rejected for good.
_Avoid_: Using it for autocomplete results (those are Candidates)

**Upsize suggestion**:
A Suggestion to take a larger Pack size of the same good because its Unit price is meaningfully lower.
_Avoid_: Bulk suggestion, Bigger pack

**Multi-buy suggestion**:
A Suggestion to take a larger quantity of an Item because a multi-buy Offer (e.g. "1+1 gratis", "2e halve prijs") then makes each cheaper.
_Avoid_: Bulk suggestion

**Candidate**:
A Product autocomplete offers while the shopper types to add an Item, shown with its price at each Store.
_Avoid_: Suggestion (that means a Validation proposal)

## Data

**Connector**:
The component that fetches Listings and Offers from one Store.
_Avoid_: Scraper, adapter, integration

**Catalogue**:
All the Listings an **Installation** can find and compare, across every Store, shared by its **Households**.
_Avoid_: Baseline catalogue, dataset, dump

**Block**:
A Store refusing the app: it says no, shows a challenge page, or answers without data that is certainly there. Failing to reach a Store is not a Block.
_Avoid_: Ban, outage

**Catalogue refresh**:
The weekly fetch of a Store's Listings and prices into the Catalogue, each Store on its own. Not a Price check, which covers only the List's Items, on demand.
_Avoid_: Import, sync, crawl
