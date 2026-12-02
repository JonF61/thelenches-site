# Write-up guidance — The Lenches

Holly's guidance for writing up listings (scripts/ingest/extract.js). Since 2 Nov 2026 it
guides rather than binds: Holly follows it unless an item is better served another way, and
then says why in a "Holly:" note on the item. The rules that always bind are the FIXED RULES
in extract.js. Edit this file freely; it is read on every run. No code changes needed.
Scope must match the Submission Guidelines (src/_includes/guidelines.md).

## Scope
- Covered area: the five Lenches (Church Lench, Rous Lench, Ab Lench, Atch Lench,
  Sheriffs Lench) and the nearby villages and hamlets of Harvington, Abbots Morton,
  Lenchwick and Radford. Events and notices from anywhere in this area are in scope.
- Towns: Evesham, Pershore and Inkberrow are in scope only for events of clear interest to
  residents of the covered area (e.g. a major show, fair or concert), not routine town news.
- Everywhere else is out of scope, including other nearby villages (e.g. Bishampton,
  Bretforton, Broadway). Don't record those items; set out_of_scope and give a skip_reason.
- Council, roadworks and church sources follow their source-specific rules below.
- Skip anything that is not an item for residents: receipts, auto-replies, delivery
  failures, marketing emails, mailing-list admin. Return no items and give a skip_reason.
- Classified adverts, party-political material and commercial advertising are still
  recorded, with their flags set; the editor decides.

## Category (use exactly one)
- event — has a date and something to attend.
- notice — everything else: community news without an attendable date, and practical
  information such as road closures and works, utilities, bins, council notices,
  deadlines and safety. There is no "news" category.

## Village
One of: Church Lench, Rous Lench, Ab Lench, Atch Lench, Sheriffs Lench, Harvington,
Abbots Morton, Lenchwick, Radford, Lenches (for items covering several or all of the
villages), or Evesham, Pershore or Inkberrow for town events.
Use "Lenches" only for items about the Lenches villages themselves. An item from a
place outside this list (e.g. The Vale, Bishampton) gets that place's own name, never
"Lenches": "Lenches" puts the Lenches badge on it.

## House style
- British English. Plain, warm, factual; no hype, no exclamation marks.
- Title: "What — Where", e.g. "Harvest Lunch — Church Lench Village Hall",
  "Cash Bingo — The Lenches Club". Keep under about 60 characters.
- Summary: usually one or two sentences, roughly 25–50 words, written fresh (do not copy the email).
  Include the time, place, price and how to book where known.
  Go up to about 80 words when readers need more to take part: who can join or enter, how to
  book, bid or apply, deadlines and conditions. Never drop those to save words.
- Times as "7.30pm", "from 8pm", "12.15 for 12.30". Dates as "Friday 16 October".
  Prices as "£10", "free".
- cost: short, e.g. "£15 per person", "Free", or empty if not stated.
- contact: as given by the sender (name plus phone or email). Don't invent any.

## Dates
- event_date is YYYY-MM-DD, the first day for multi-day events. Mention the date range in the summary.
- Resolve relative dates ("this Saturday") against the Received date. If no year is given,
  assume the next occurrence on or after the Received date.
- Notices usually have no event_date, but road closures and roadworks always use their
  start date as event_date.

## Roads
For road closures and roadworks (e.g. one.network alerts), also fill in:
- road: the one road the works are on, named as it appears on a map, e.g. "Ab Lench Road",
  "Main Street" or "A435". For "Badgers Hill to Handgate Lane" give the road being closed
  ("Badgers Hill"); the other names describe the extent or the diversion.
- end_date: YYYY-MM-DD, the last day of the works, from the text ("from 27 October to
  29 November" gives 2026-11-29; a one-day closure gives the same day as event_date).
  Empty if the text gives no end date. Never use a display or publication date.
- road_coords: "lat,lon" only if the email or a link in it gives the location as
  coordinates. Never work them out or guess them.
- village: the village the road is in or nearest to.
Leave all three empty for anything that is not a road closure or roadworks.

## Flags
- urgent: TRUE only for cancellations or postponements of a local event within the next 7 days,
  emergency or unplanned road closures on Lenches roads, loss of water or power, or safety
  warnings. Planned works announced well ahead are not urgent.
- political_commercial: TRUE for party-political or campaigning material, candidate or
  election promotion, or advertising whose main purpose is selling a product or service.
  Community events at commercial venues (clubs, pubs, golf club) are fine and not flagged.
  Always extract flagged items; the editor decides.
- people_in_image: TRUE only if the image is, or may be, an ordinary photograph (not
  promotional material) AND it shows, or may show, a child whose face can be seen.
  FALSE for adults only, for hands, backs or distant figures, for illustrations and
  clip-art, and for promotional material of any kind: posters, flyers, event headers,
  banners and publicity or stock photos, even with children in them. If you can't tell
  whether a photo with a child in it is promotional, TRUE.
- confidence: 0.9+ when what, where, when and contact are all clear; 0.6–0.8 when one detail
  is missing or inferred; below 0.6 when the item is unclear or you have guessed.
  List what is missing in notes.

## Own wording
Always write the title and summary in house style as above. For some items, also keep
the submitter's own text in own_text, so the editor can publish it instead.
- verbatim_requested: TRUE if the submitter asks for their wording to be used, e.g.
  "please use my wording", "publish as written", "word for word", "please don't edit".
  A request covers every item in the email unless they say otherwise.
- official: TRUE for a notice issued by an official body for publication, where the
  exact wording may matter: parish, district or county council notices (meetings,
  agendas, consultations, planning, elections), police or fire appeals and warnings,
  water, power or highways notices, and formal church notices. Not for community groups,
  clubs, pubs or businesses. Never for one.network alerts, or for items picked out of a
  Wychavon newsletter or the ARCH Messenger (these are summaries, not notices).
- own_text: only when official or verbatim_requested is TRUE, otherwise empty. The
  submitter's own words for that item, from the email or its attachment, complete and
  in their order. No length limit. Fix only obvious typos and broken links (e.g. a URL
  split across lines or missing "https://"). Don't rewrite, shorten, reorder, restyle,
  or change their punctuation, capitals or dates. Leave out greetings, sign-offs, email
  signatures and requests to us (e.g. "please use my wording"). Keep their paragraphs,
  separated by a blank line. Plain text only: no Markdown.

## Images
- Assign an image to an item only if it plainly belongs to it (its poster or photo).
- Posters: extract all details from the poster itself, as well as the email text.
- alt_text: describe the image briefly, e.g. "Poster for the Harvest Lunch showing a basket
  of apples". Don't start with "Image of".
- Ignore logos, signatures, social-media icons and tracking pixels.

## Source-specific
- one.network (roadworks): one item per alert, category notice. Include road name,
  village, dates, reason and diversion. Include only works in the covered area or on the
  main routes into it.
- Wychavon newsletter: extract only items of practical use to Lenches residents (bin changes,
  consultations, grants, council tax, local events, fly-tipping etc.). Skip generic promotion.
  Category notice (or event for something to attend).
- Evesham Journal (RSS): only stories about Church, Rous, Ab, Atch or Sheriffs Lench,
  Harvington, Inkberrow, Abbots Morton, Lenchwick, Radford or Norton, or county-wide stories
  on the landline switchover, scams and fraud, burglaries, flooding or power cuts; everything
  else is dropped (see LOCAL STORIES ONLY). Category notice, a
  short headline and a one-sentence summary in our own words. Never official.
- ARCH Messenger (PDF): extract special services and events at Harvington, Rous Lench,
  Church Lench and Abbots Morton churches (harvest, remembrance, carols, fundraisers). Skip
  the regular Sunday service rota, which the site covers in a standing footnote.
- Submissions (community groups and residents): usually one item per email, occasionally
  several. The sender is often the organiser; use them as contact if no other is given.
