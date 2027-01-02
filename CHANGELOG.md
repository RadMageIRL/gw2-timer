# Changelog

Every version of GW2 Timer and what changed in it, newest first. Dates are the day I released each one.

The schedule data has its own revision numbers (r1, r2, ...), listed under "Schedule data" below. A revision is either a **schedule change** (a start time, cycle or event added or removed) or **metadata only** (a label, note or verification status changed; no time moved).

## v0.5.2 (2027-01-02)

One correction in Streamer Mode's dialog, a link to Streamer Tools, and a new page title. No event time, Trading Post function, saved setting or overlay address changes, overlays already in OBS go on as they are, and the schedule data is still r1.

Added
- A Streamer Tools link in the footer, to the page on radmagelabs.com that lists the OBS overlays of all my trackers.

Changed
- The page title is "GW2 Timer: Guild Wars 2 World Boss & Meta Timers | Fansite". It says what the page does and keeps the fansite label that ArenaNet asks for in the browser title bar. The description that search engines and link previews show now names the OBS overlay.

Fixed
- The preview in Streamer Mode no longer scrolls sideways when a scroll bar takes some of its width, as it could with several timers or large text. It now scrolls up and down only. Overlays in OBS never had this fault.

Maintenance tools
- The browser tests now check the preview in short and tall sizes, with scroll bars that take width and ones that do not, and with every section of the dialog open and closed.

## v0.5.1 (2027-01-01)

Streamer Mode, which shows the timers as an overlay in OBS, and maintenance: a fresh item list, more patience with slow order books, and plainer words about where the times come from. Nothing new is saved, settings and favorites carry over unchanged, and no event time moved: the schedule data is still r1.

Added
- Streamer Mode, in the header and the footer. It opens over the page: choose world bosses, meta-events, resets or day and night, set the layout, colors and size against a live preview, and copy an address to use as a browser source in OBS. Every setting is in that address. There is no account, and nothing is saved on the page or on a server.
- The overlay is a page of its own, transparent by default, that shows only the chosen timers. Its times come from the same schedule as the page, and an event marked Unverified says so there too, in every layout. A time you changed with Adjust stays on the page and is not in the overlay. The small radmagelabs.com line can be turned off.
- Streamer Mode's files load when you open it, not before.

Changed
- The Trading Post item list is new: 28,004 items, 21 more than the list of November 15, 2026, none removed.
- Order books get 15 seconds to answer instead of 8, because ArenaNet's API can be slow with them. When a try fails the page says why and which try comes next, and it stops after 3. If none worked, it says how many times it tried and offers Try again. A book that is already shown stays, with its time.
- "Documented" says what it means. Every Documented time comes from the Guild Wars 2 Wiki, and the second source that agrees is another wiki page or a community timer based on the wiki. Earlier versions called those sources independent. They are not, and the page, the README and the data now say so. No label or time changed.
- The description that search engines and link previews show now covers reminders, calendar export and the Trading Post, and the page's structured data lists its features.

Fixed
- A new search, Show more, and a favorite starred in another tab said "not requested yet" beside each price for a moment before "loading...". The prices are now asked for before the rows are drawn.

Reviewed
- ArenaNet's game updates from November 16 to December 17, 2026, in the wiki's copy, because ArenaNet's forum refused my requests. I found no schedule change in them. All 35 waypoints still match ArenaNet's API.
- Corrected: an earlier review called the open-world Fractal Incursions limited-time. The wiki lists them as permanent. The timer does not cover them yet.

Maintenance tools
- The patch review no longer reports a clean result when it could not read its sources. It names what was not read, ends with an error, and checks the wiki's list of updates as a second source.

## v0.5.0 (2026-11-18)

Trading Post analysis in item details and the search: a quantity calculator over the real order book, price filters, observed book depth near the best price and a defined return on cost, with every price saying when this page received it. Nothing new is saved: settings and favorites saved by earlier versions carry over unchanged, the item list is still the one of November 15, 2026, and the schedule data is still r1.

Added
- Quantity calculator in item details. After you ask for an item's order book, choose 1, 5, 10, 50 or 100 units or type any whole number up to 250 (one Trading Post transaction), and the page walks the order book price by price: what buying that many now would cost, what selling that many now would bring before and after fees, the average price, and which prices and how many units of each it reaches. Choose how the units are got (bought now, or a buy order at the book's highest) and how they go (sold now, or listed at the book's lowest), and it shows the profit or loss, the return on the cost and the break-even. What can be done at once is kept apart from what only might happen: a buy order may never fill and a listing may never sell, and each says so. Changing the amount or the choice asks ArenaNet for nothing.
- When the order book holds fewer units than asked, the page says how many it holds and works out no cost, proceeds, profit, return or break-even for the amount.
- When a sale crosses several prices, the fees are worked out both on the whole sale and on each price, and both results are shown when they differ. ArenaNet does not publish which applies; they are two estimates, not limits.
- The order book says what is wrong with it. ArenaNet's answer sometimes repeats a price level and can lack one where it does; a repeated price is counted once, rows that cannot be read are left out and counted, a book that arrives out of order is sorted, and every figure that reaches such a place is marked uncertain.
- Price filters in the Trading Post search, behind a Price filters button: the highest buy order from and to, the lowest sell listing from and to, the potential margin at least (in coins, and as a percentage of the highest buy order), and the total queued units wanted and listed, at least. Amounts are typed as coins (2g 50s 10c, 75s, 40c). They work with the search, the type and rarity filters, favorites and every sort; a price sort ranks the items that pass.
- The filters give three answers, not two. An item passes, or it does not, or it is not checked because its price is not loaded: such an item is listed after the ones that pass, marked "Not checked against the price filters" with why its price is missing, and is never dropped, never counted as passing and never treated as a price of 0. A line under the sort gives the three counts, and says "all" only when every match was checked. An item the API has no price for does not pass.
- The two quantity filters are named for what they are: the totals ArenaNet reports for every buy order and every sell listing together, at any price. They are not what can be bought or sold near the best price; an item's order book, in its details, shows that.
- A field that cannot be read (2.5g, a range whose from is above its to) is said in words and not applied; the other fields still are.
- Refresh the order book, in item details. The book that is shown stays, with its time, until a newer one arrives; when the API does not answer, it stays and the page says why.
- Observed book depth near the best price, with the order book: the units the book shows within 5% of its own highest buy order and of its own lowest sell listing (both ends included), how many prices that is, and the side's whole depth beside it. It is called observed book depth, not liquidity that can be counted on; it is marked uncertain where ArenaNet's answer repeats a price within that range or has rows that cannot be read, and it sits under the stale warning when the book is no longer current.
- Return on cost in the calculator is now defined where it is shown: the profit or loss divided by the cost, with the two numbers, for the amount and the two ways chosen, under the same conditions as the profit or loss (if the order book is still as ArenaNet reported it, or only if the buy order fills and the listing sells). Both results are shown when the two fee estimates differ. The profit or loss, the return and the break-even are marked uncertain when they are worked out from prices the order book is not sure of.

Changed
- Prices, the order book and the gem rates say when this page received them, and only that: ArenaNet's answers carry no time, so when ArenaNet last updated them is not known, and the page now says so instead of "fetched" or "Prices from" a time. Item details add that ArenaNet lets an answer be reused for up to 2 minutes (prices) or 20 minutes (an order book), so what was received can date from before the time shown; the gem exchange sends no such allowance, and none is claimed. The About text no longer says the API "can be a few minutes behind", which was never measured. The page still asks through the browser's ordinary cache.
- An order book received 5 minutes ago or more is marked stale (old after an hour), and its figures are no longer presented as tradable now.
- The order book's tables show the best five prices on each side, or as many as the amount reaches (up to twelve, then a line for the rest), with the units the amount takes of each. When the book's best prices differ from the prices above it, the page says so: the two are separate answers from ArenaNet.
- Asking for the order book no longer cancels a price still on its way for the same item.
- A price sort (and a price filter) asks again for prices that are no longer current before it uses them, when there are 1,000 matches or fewer. Before, it asked only for prices it did not have, so a sort chosen later could rank prices loaded long before. Over 1,000 matches the prices cannot all be asked for again without loading the whole market, so the line says how old the oldest price used is.
- Every match's price for a sort or a filter is now asked for in one go: at most 5 requests for a search. Before, the rows shown were asked for first and the rest after, which took 6 requests for 801 to 1,000 matches.

Fixed
- Copy link (in an event's or an item's details), Copy chat code (in an item's details) and the Adjust panel's -5 min and +5 min buttons now have their visible words in the name a screen reader reads and speech input listens for. They were named "Copy a link to", "Copy the chat code for", "Five minutes earlier" and "Five minutes later", so saying what is on the button did not reach it.

## v0.4.1 (2026-11-16)

A home for the Trading Post. Settings and favorites saved by earlier versions carry over unchanged, and the schedule data is still r1.

Added
- Trading Post home: with nothing typed and no filter, the Trading Post opens on Market Watch and Browse by type instead of an empty list. Market Watch is a fixed set of eight familiar items used in crafting, chosen by hand, with their highest buy order and lowest sell listing asked for from ArenaNet's API when the home is shown (one request for the prices, one for the icons), each with when it was fetched. It is not a ranking. Browse by type shows the item list's 16 types with their item counts; choosing one opens its results at once, and Trading Post home returns.
- Your favorites on the Trading Post home: your newest 8 favorites with their prices, asked for in the same request as Market Watch's, and Show all for every favorite. With none, it says how to add one; a saved favorite the item list no longer has is counted and said.
- Gem exchange on the Trading Post home: what 100 gold buys in gems and what 400 gems sell for, from ArenaNet's exchange when the home is shown (one request each), with when. Each direction is its own price and the rate changes with the amount, so neither line is presented as the other reversed. When the API does not answer, no rate is shown.
- Break-even listing price in item details: the lowest price at which listing one unit would give back at least the highest buy order after both fees, with where a gain of 1 copper starts and how the lowest sell listing compares. An estimate, as every result after fees is.
- Sort by potential margin %: the potential margin as a share of the highest buy order. Items with no buy orders have no such share and come after the ranked ones; over 1,000 matches it ranks only the prices loaded, as the other price sorts do.

Changed
- Item details lead with the highest buy order, the lowest sell listing and the potential margin, large, then when they were fetched; the arithmetic and the caveats follow, smaller.
- The Trading Post's notes (the item list's date, fees and margin, what is saved) are behind three pills under the results, so they take one line until opened.
- The item search is larger, as the Trading Post's first control.
- The page title is "GW2 Timer | Unofficial Guild Wars 2 Fansite", as ArenaNet's Content Use Policy asks of fan sites ("including in the browser title bar"). The description is unchanged.
- Item details name the margin's denominator: a percentage of the highest buy order.

## v0.4.0 (2026-11-16)

A Trading Post explorer beside the timer, and Add to calendar. Settings saved by earlier versions carry over unchanged, and the schedule data is still r1.

Added
- Trading Post: a second mode beside Event Timers, chosen with the switch at the top of the page. Switching does not reload the page; each mode keeps its search, filters, sort and place, and the timer and its reminders keep running while the Trading Post is shown. `#market` links straight to it. Event Timers is still what opens by default.
- Search the 27,983 items that had a Trading Post price on November 15, 2026, by name or id, and filter by type, rarity or favorites. The list is updated by hand, so items added to the game since then cannot be found until the next update; the page says when the list was made.
- Prices from ArenaNet's public API, asked for when you search: the highest buy order and lowest sell listing with their quantities, the spread, and a potential margin after the 5% listing fee and 10% exchange fee. Every price says when it was fetched, and stale and old prices are marked in their rows. A row with no price says why: not on the Trading Post, still loading, waiting because the API asked for fewer requests, or not loaded with the API's error. No price is ever estimated.
- Price sorts say which items they rank. Over 1,000 matches they rank only the prices loaded so far. Load whole market, only when you choose it, asks for every price (140 requests) with progress and Cancel, and says whether the load was complete or partial; only a complete one is called the whole market.
- Item details: both prices, what selling now or listing at the lowest price would give you after fees, the potential margin, the order book, the chat code, and a link to the item (`#market/item/<id>`). Results after fees are estimates: how a fraction of a copper is rounded is not published.
- Favorites: star items to keep them at hand, saved in this browser as item ids.
- Add to calendar: a calendar file (.ics) of scheduled starts, from an event's details (its next start) or from the new Calendar button by the filters (starred or chosen events, for the next start or the next 24 hours, 3, 7 or 30 days), with an optional alarm 5, 10 or 15 minutes before. Every start is its own entry in UTC from the timer's own schedule, so daylight saving cannot move it; unverified times and times set with Adjust are marked in the entry's title. The file does not update itself, and whether its alarm is used, or what importing it again does, depends on the calendar app; the dialog says so.

Accessibility
- The mode switch is a labeled group of two buttons that say which one is pressed. Back and Forward follow each switch, and a skip link goes to the item search when the Trading Post is shown.
- Prices, quantities and losses are read out in words ("17 silver 10 copper", "a loss of 87 copper"), and a row's price state is said in words, not only by color.
- Item details are a dialog named by the item; Escape and Back close it and return focus.

Security and privacy
- The Trading Post asks ArenaNet's API (api.guildwars2.com) for prices and item details, and loads icons from render.guildwars2.com, only after you open it. The timer makes neither request. The page's content security policy adds exactly those two addresses.
- No account, no API key, no cookies: the Trading Post's requests carry nothing of yours. Prices are kept only while the page is open and are never saved. A calendar file is made in this browser; nothing about it is sent anywhere.

## v0.3.0 (2026-11-14)

Reminders for starred events, a Find field, a details view and link for every event, and Share. Settings saved by earlier versions carry over unchanged, and the schedule data is still r1.

Added
- Reminders: a notice on the page, with a count in the tab's title, 5, 10 or 15 minutes before a starred event starts. They are off until you turn them on with the Reminders button in the filters. A notice shows the start in your time with a countdown, has Copy waypoint and Dismiss, and says when a time is unverified or is your own adjusted time. Several events due together make one announcement. On a phone the notices show one at a time, with "+3 more" and Dismiss all beside the notice's buttons where there is room.
- What reminders cannot do, said in the Reminders dialog, in About and in the README: they work only while the page is open; they are not notifications from your browser or your computer; a background tab can be about a minute late and a sleeping tab cannot remind you; a reminder is never shown after its event has started; with several tabs open one of them gives each reminder; and the page's two addresses keep separate settings.
- Find: type part of an event, map or region name to narrow Scheduled now and Coming up. A match that is not in your lists is named, with the reason (hidden, filtered out, or starting later than the span shown) and its next start. A search is never saved.
- Event details: every event's name opens a small view with where it is, its next start or how long its window stays open, how often it runs, how sure its time is, and why it is not in your lists when it is not.
- Links to one event: Copy link in the details gives an address such as `#event/tequatl-the-sunless`. A link names the event and nothing else, and opening one changes none of your settings. Back closes the details.
- Share and Buy me a coffee, as on FFXI Timer: in a line under the header's tagline, in the footer, and in a Share and support section in About. Share always passes https://radmagelabs.com/gw2-timer/, whichever address the page was opened at, and nothing of yours. Where the device has a share sheet it opens that; otherwise, or if the sheet fails, it copies the link. Closing the sheet does nothing, and Share in About closes About so you see that the link was copied. Buy me a coffee opens buymeacoffee.com in a new tab, so reminders keep running in this one.

Changed
- On a phone the filters fold under one Filters button beside Find, so the events start higher on the screen. A line under it says what is narrowing the lists.
- The names in Events this timer covers are links to each event's details.
- With Show set to Starred and nothing starred, both lists say how to star an event.
- The weekly reset countdown no longer breaks across two lines on narrow screens.

Accessibility
- A reminder is announced once, politely, and never takes focus; the notice area is a named region that is not read out as it counts down. When a notice is dismissed, focus moves to the next one, or to Coming up.
- The page keeps room below its footer for the reminder notices, and a control that takes focus is scrolled clear of them.
- The Find status speaks once per pause in typing, not per letter. The event details are a modal dialog named by the event, and closing them returns focus to the name that opened them.

Security and privacy
- Nothing new leaves the browser: reminders, Find and links make no request, and the page's content security policy is unchanged. A link's own text is never written into the page.
- Reminder settings and the record of reminders already given are saved in this browser only, apart from your other settings, so going back to an earlier version loses nothing.

## v0.2.1 (2026-11-08)

The page no longer jumps as it loads, its title says Guild Wars 2, and it lists every event it covers. Nothing about the schedule or your settings changes.

Changed
- The page title is "GW2 Timer: Guild Wars 2 World Boss and Meta Event Timers", and the tagline reads "Guild Wars 2 Boss & Meta Timers".
- The scripts load together and the page appears already filled in, instead of drawing an empty frame and then moving everything down. While the first headlines load, the news panel keeps their room.
- The page's search and link-preview details now describe it the same way as the other RadMage Labs apps.

Added
- Events this timer covers: a closed section at the bottom that lists every world boss and meta-event by region, with its map and how often it starts. It is part of the page itself, so it reads without JavaScript, and the build makes it from the same data as the timer.
- A line in the footer with links to FFXI Timer, FFXIV Timer and D4 Tracker.

Accessibility
- Region chips are named by what they show, then the full region name ("HoT (Heart of Thorns)").
- The RadMage Labs link in the tagline is underlined.

## v0.2.0 (2026-11-08)

Latest news moves to the top, a new Schedule notes section, and usability fixes across the event lists. Settings saved by v0.1.0 carry over unchanged.

Changed
- Latest news now sits under the clocks and resets, above the filters and the event lists. It shows the three newest headlines with their dates, and Show all 5 lists the rest; the page remembers which you chose. The panel names ArenaNet as the source, and news can still be turned off.
- "Happening now" is renamed "Scheduled now", to match what it shows: events inside their scheduled window. The "Scheduled now" pill on each card is gone, since the heading says it.
- Coming up shows the countdown right under each start time, in bold, and a start less than 10 minutes away turns green. UTC moves below the countdown.
- Starred events are tinted, and they list first in Scheduled now as well as in Coming up.
- The filters have visible Show and Regions labels. Region chips show a check mark when on and a dashed outline when off, instead of strike-through text.
- The buttons in Coming up line up in columns whether or not a row has Adjust.
- Compact mode fits each Coming up row on one line and tightens the cards.
- On phones and touch screens every button is at least 36 px tall.

Added
- Schedule notes, a closed section at the bottom: the schedule revision, the review and source-check dates, how many events are documented, confirmed in game, disputed and unverified, what each of those means, and the events whose times are uncertain, with your own time when you have used Adjust.

Fixed
- A headline with a dash typed straight into ArenaNet's feed (rather than written as an entity) showed that dash as is. Every dash in a headline now shows as a plain hyphen, including headlines saved in the browser by v0.1.0.

Accessibility
- Adjust, Show (in Hidden) and the news links name their event or say they open a new tab. A start after midnight says its day ("Tomorrow") to screen readers. The clock has a name, and a second skip link goes to Scheduled now.

Security
- News titles drop direction-override and control characters, and the feed reader ignores items inside comments.
- The build refuses a daily schedule whose windows overlap.

## v0.1.0 (2026-10-25)

First public release.

Added
- Happening now: the world bosses and meta-events inside their scheduled window, with the time left in the window. Labeled "Scheduled now", never "live": the game publishes no live event state.
- Coming up: every start in the next 1, 2, 4 or 8 hours in your local time, with UTC alongside, and Today/Tomorrow breaks.
- 15 world bosses (the game's daily world boss list) and 20 meta-events from Heart of Thorns through Visions of Eternity.
- Day and night for Tyria, Cantha and Castora, and countdowns to the daily (00:00 UTC) and weekly (Monday 07:30 UTC) resets.
- Copy waypoint: puts the event's waypoint chat code on the clipboard to paste in game. Every code matches the official API.
- Wiki links for each event.
- Stars (starred events list first without hiding the rest), Hide with a list to bring events back, filters for world bosses, meta events and starred, region chips, compact mode, and dark, light or system theme. All saved in the browser.
- Unverified and Recheck labels on the few times that need them, and Adjust on the four unverified events: enter the time you saw it start and every later start follows.
- Latest news: the five newest posts from ArenaNet's official feed, loaded straight from guildwars2.com (it says so on the page, and it can be turned off). The timer works the same when news cannot load.
- Clock check against this site's own address, which corrects the countdowns when the device clock is off.
- Schedule maintenance tools: patch-note review that flags events without changing them, evidence recording, a verification report, and build rules that refuse a schedule edit without supporting evidence.

## Schedule data

- r1 (2026-10-25), first dataset: 35 events, 3 day/night cycles and 2 resets, checked against ArenaNet's game update notes through October 13, 2026. Four events start Unverified: Secrets of the Weald and Shackles of the Ancients (sources disagree), Depths of Cruelty and Convergence: Nexus of Eternity (new).
