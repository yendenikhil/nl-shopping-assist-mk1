# Using Shopping Assist NL

How the app works from where you stand: on your phone, in the shop. It follows a shopper's week: build the [List](../../GLOSSARY.md), make a [Trip](../../GLOSSARY.md), watch the [Offers](../../GLOSSARY.md), and look after the people who use it. The words with a capital letter are in the [glossary](../../GLOSSARY.md). If something goes wrong, see [troubleshooting](troubleshooting.md); to install the app, see [install](install.md).

Every page has the same bar: **List**, **Trip**, **Search**, **Offers** and **More** on a phone (the bar is at the bottom), and every page in a bar at the top on a wider screen. A number on List says how many [Items](../../GLOSSARY.md) it holds, and a dot on Trip says a Trip is open.

## The List

The List is your [Household](../../GLOSSARY.md)'s one lasting list of what it buys. An Item stays on it after you have bought it, ready to be [Picked](../../GLOSSARY.md) again next week, so you add each thing once.

- **Add an Item.** Type in the box at the top of the List ("Add a product, e.g. melk bio"). The app shows [Candidates](../../GLOSSARY.md): products with their price at each [Store](../../GLOSSARY.md) your Household uses. Tap one to add it. The Search tab finds the same products, with more room.
- **[Store brand item](../../GLOSSARY.md).** Tick "Store brand (own label, never compared)" before you search for a chain's own-label product. It is tied to that one Store and the app does not compare it.
- **Quantity and Picked.** Change the quantity on the Item. A ticked Item is Picked: it goes onto the next Trip. Untick what you do not need this week.
- **A fallback.** "+ fallback" gives an Item a second [Product](../../GLOSSARY.md) to buy when the first one is not sold anywhere your Trip can reach.
- **Prices.** Each Item shows its best price and where. When it costs clearly less than usual (at least 5% below its [Usual price](../../GLOSSARY.md), judged from its [Price history](../../GLOSSARY.md)) it says **[On Offer](../../GLOSSARY.md)**, whether or not a Store's folder lists an Offer. "Check prices" asks the Stores for the current price of the Items on the List: a [Price check](../../GLOSSARY.md).
- **Cheaper ways to buy.** The app may make a [Suggestion](../../GLOSSARY.md): buying a larger [Pack size](../../GLOSSARY.md) with a lower [Unit price](../../GLOSSARY.md) (an [Upsize suggestion](../../GLOSSARY.md)), or a larger quantity because a multi-buy Offer makes each cheaper (a [Multi-buy suggestion](../../GLOSSARY.md)). Accept it for one Trip only, or turn it down for good ("reset" brings the suggestions back).
- **Removing.** The × removes one Item; "Clear all" empties the List. Both can be undone, see the [Activity](../../GLOSSARY.md) below.

## The Trip

A Trip is one shopping run, split into one list per Store, so that in each shop you hold only what is cheapest there.

1. **Validate.** On the List, "Validate the picked Items" ([Validation](../../GLOSSARY.md)) checks the current prices of the Picked Items and adds them to the open Trip, starting one if there is none. Only one Trip is open at a time.
2. **Check the draft.** The Trip page opens as a draft ("Validate the Trip"): each Item at its best Store, with why, if it was moved. You can reject an option, take an Item off the Trip, or exclude a Store for this Trip ("Stores for this Trip"). Two numbers in Settings, under "Store assignment", steer the split: the *move threshold* (an Item is sent to another Store only if that saves at least that much) and the *Store cap* (the most Stores one Trip may use; the default is 3). An Item no chosen Store sells is under "Not matched", with the reason; tap it to choose a substitute.
3. **Confirm Trip.** The draft becomes the [Store lists](../../GLOSSARY.md). "Back to draft" is there until you have ticked something off.
4. **Shop.** Tick Items off in each shop. Under each ticked Item is who ticked it and when, and what a partner ticks shows on your phone within seconds.
5. **Close Trip.** Whatever you did not tick stays on the List, Picked again for next time.

The Trip's total is shown at the bottom. Prices more than 14 days old are marked "stale".

## Search

The Search tab finds any product in the [Catalogue](../../GLOSSARY.md) at every Store your Household uses, with the price of each [Listing](../../GLOSSARY.md). A price shows whether it was fetched "live" at a time or comes from the weekly [Catalogue refresh](../../GLOSSARY.md). Tick two results at different Stores and tap **Same item** to tell the app they are one Product. Jumbo's range is never read in full: its Listings come in as you search, so the first search for something at Jumbo may show less.

## Matches

The app compares Stores by deciding which Listings are the same Product. It links two automatically only when their size and attributes are identical (ADR-0002); a link it is unsure about becomes a question.

- **Review** (under More on a phone) lists those questions, "Same Product?", for the Products on your List or bought before. Tap **Same Product** or **Different**.
- **Linked** lists the Products sold at two or more Stores that are on your List or were bought before. Tap "Not the same" on a link that is wrong.

An automatic [Match](../../GLOSSARY.md) is shared by everyone on the [Installation](../../GLOSSARY.md). What you decide is your Household's own: it overrides the automatic one for you alone, and no other Household sees it.

## Offers and Watches

Every Product of an Item on your List, picked or not, is [watched](../../GLOSSARY.md): there is nothing to switch on. Once a day the app reads each Store's [Offer folder](../../GLOSSARY.md) and your Items' Offers.

- **The Offers tab** has "Your Items on Offer" and, below, "This week's Offers": the whole folder of each Store you use, searchable, with "+ add to List" on the ones the Catalogue knows. A line at the top of every page says how many of your Items are on Offer this week.
- **A message on your phone.** Where your Household has set a topic under "Push notifications" in Settings, the app sends the alert through [ntfy](https://ntfy.sh): subscribe to that topic in the ntfy app. Each Offer is sent once. The ntfy server belongs to the Installation, and on a public server you should choose a topic that is hard to guess. Leave the topic blank for no messages.
- What counts is the [Effective price](../../GLOSSARY.md): what you would actually pay for the quantity on the List, with the Offer applied, such as "1+1 gratis" or "2e halve prijs".

## Households and Members

An Installation is one running copy of the app. It has one or more Households, and each Household has [Members](../../GLOSSARY.md): the people who sign in with a name and a password (15 to 256 characters, with no other rule). A Member belongs to exactly one Household. A Household shares its List, Trips and Matches among its Members, and sees nothing of another Household's.

The [Owner](../../GLOSSARY.md) is the Member who runs the Installation. An Owner chooses which Stores the Installation may ask (the [Allowed](../../GLOSSARY.md) Stores in Settings) and which Households and Members it has. Each Household picks, among the allowed Stores, the ones it uses ("Stores we use"). Owners see a Household's name and its Members' names, never its List, Trips or Matches. They can read everything on the machine the app runs on, so run the app only where you trust them.

Settings lists the Members of your Household. An Owner can also make a Member an Owner, remove a Member, and make a reset link (below).

## Invitations

A new person joins through an [Invitation](../../GLOSSARY.md): a link, not a code. Any Member makes one in Settings ("Invite someone to this Household"), and an Owner can also make one for a Household that does not exist yet ("Invite a new Household"). Copy the link and send it yourself. It works once, for 7 days. The person opens it, reads who runs the Installation and who is in the Household, picks a name and a password, and is in. The [Getting started card](../../GLOSSARY.md) on the List also has a button for it.

## Reset links and passwords

Someone who has forgotten their password asks an Owner for a [Reset link](../../GLOSSARY.md). The Owner makes it in Settings ("Make a reset link" next to the Member) and sends it. It works once, for 24 hours, and using it signs the Member out everywhere else. An Owner who forgot theirs runs a command on the machine; see [install](install.md#5-add-people). To change a password you remember, use "Change password" under More. "Sign out" under More ends this phone's sign-in and "Sign out everywhere" ends all of yours.

## The Activity

Under More, **Activity** is your Household's record of every change its Members made: who, what and when, newest first. Nothing else is in it: what the app does by itself (the nightly refresh, Offer fetches) is not.

- **Undo.** After your own change a bar says what you did, with Undo, for 8 seconds. Any entry in the Activity has an Undo button, as long as nothing has changed that thing since; otherwise it says who changed it. An undo is itself an entry. Price checks, Validation and closing a Trip cannot be undone.
- **Catching up.** A page reloads when you come back to it. The List and a Trip being shopped also check for changes by themselves, so two phones in the shop show the same Trip.
- **Installation activity.** Owners also have an "Installation activity" page under More: what Owners did (allowing a Store, making a reset link, removing a Member) and what was started by hand with the commands. It cannot be undone and Members do not see it.

## More

Besides Review, Linked, Settings and Activity, More has the Getting started card's switch (the card shows each Store's first fill and a short checklist; hiding it is per Member), a link to the app's source code, and the sign-out buttons.

For the code and how it decides things, see [how it works](../dev/how-it-works.md).
