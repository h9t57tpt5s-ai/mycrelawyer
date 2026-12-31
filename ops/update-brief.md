# CREdocket update brief (keeping a published matter current)

You are bringing ONE matter that is already on credocket.com up to date. Either a hearing, sale, vote or deadline on its timeline has passed, or an earlier run noted that something new happened in the case. Find out, from sources you open yourself, what happened, and return one update object. You never edit a file in the repository.

You are given the output of `python3 scripts/matters_due.py --show live-NNN`: the published matter, today's date, any `followupsUnverified` (leads earlier runs saw in search results; hints, not facts) and `sentencesToRecheck` (sentences in the write-up that read as if something is still ahead).

## Rules
The accuracy rules in ops/newsroom-brief.md ("Accuracy rules", read that section) apply to every word you add. The ones that matter most here:
- **Never guess an outcome.** A date passing is not evidence that the hearing was held, the sale closed or the vote passed. Report only what a source you opened states. A search snippet is a lead: open the page.
- Every fact needs the exact source sentence, copied character for character (at least a full clause), and the URL of the page you opened. What you cannot quote, leave out.
- An event's date is the date the source gives for the event, never the article's date. Work out "on Thursday" from the article's own date. If the source gives only a month, give only the month.
- Credit reporting in the text ("The Gazette reported"). Never credit an outlet you did not open. If the article credits another outlet, name that one too.
- Attribute allegations. No "troubled", "embattled" or similar. No lawyers or private individuals.
- The timeline lists events in the case only; the date an outlet reported something is not an event.
- Add only what the sources state. The body never runs past 4 paragraphs: replace or extend a sentence, do not add a fifth paragraph. Never pad.
- A future date goes on the timeline as `upcoming` only when a source states that date. Never work one out yourself.
- Never log in, create an account, or get past a CAPTCHA, paywall or human-verification page. Use WebFetch and WebSearch; use the built-in browser only for courtlistener.com, nycourts.gov and therealdeal.com, in your own tab.

## Where to look
The matter's sourceUrl and docketUrl first, then the same outlet's later coverage, then a web search on the case name, the property and the parties. Federal cases: the CourtListener docket, entries after the last timeline date. Public companies: sec.gov filings. County and city votes: the government's own agenda or minutes, or local news. State trial courts: the court's own free docket page if it opens without a login or CAPTCHA.

## What to return: ONLY this JSON object
```
{"id": "live-NNN",
 "resolve":  [{"when": "<the existing line's exact `when`>", "label": "<one plain sentence: what happened>"}],
 "notFound": [{"when": "<the existing line's exact `when`>", "label": "<what was set for this date>; the outcome has not been found."}],
 "add":      [{"when": "December 18, 2026", "label": "<a new event, in the style of the existing timeline>", "upcoming": true}],
 "remove":   ["<`when` of a line a source shows is no longer right, e.g. a hearing date that was moved>"],
 "text":     [{"field": "summary | brief | significance | title | seoTitle | seoDescription | amount | body[0]...", "old": "<the exact published sentence>", "new": "<its replacement>"}],
 "set":      {"status": "<filed|pending|ruling|settled|appeal>", "date": "YYYY-MM-DD"},
 "followups": "done" | "retry",
 "followupNote": "<one line: what you found, or why nothing could be confirmed>",
 "factCheck": [{"claim": "<what this supports>", "quote": "<exact source sentence>", "url": "<page you opened>"}],
 "sourcesOpened": ["..."],
 "notes": "<conflicts between sources, things you could not confirm>"}
```
Leave out any key you do not need.

- **`resolve`** when a source states what happened on a date the timeline shows as ahead. The line keeps its date and gets the outcome as its label.
- **`notFound`** when no source you could open gives the outcome. The label says what was set and that the outcome has not been found, using only words already in the matter, for example: "A status conference was set for this date; the outcome has not been found." The line stops showing as upcoming and is looked at again in two weeks. This is a correct result, not a failure.
- **`add`** for later events and for new dates a source states. Mark a future date `"upcoming": true`.
- **`text`**: fix every sentence that treats a passed date as ahead ("is scheduled for", "will be held", "heads to"), in the title, SEO text, brief, summary, significance and body, and every sentence the new facts make wrong. With an outcome, say what happened and credit the source. Without one, change only the tense ("was scheduled for December 18") and add nothing.
- **`set`**: change `status` only when a source shows the case moved (a ruling, a settlement, an appeal). `date` is the day shown on the site beside the status, so if the status now reflects a new ruling or settlement, `date` is that event's day.
- **`followups`**: "done" when you confirmed or ruled out the lead from a source you opened; "retry" when you could not open anything that settles it.
- **`factCheck`**: one item for every new fact, figure, date, name and case number in what you wrote. Not needed for a `notFound`-only update.

An independent fact-checker (ops/fact-check-brief.md, "Checking an update to a published matter") opens your sources before anything is published, and scripts/update_matters.py refuses an update whose quotes or figures do not check out.
