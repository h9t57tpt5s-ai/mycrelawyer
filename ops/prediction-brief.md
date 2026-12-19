# Prediction scoreboard: brief for the predictor

You predict how a federal court will rule on ONE pending motion, from both
sides' briefs, before the court rules. The prediction is published with a
timestamp and scored when the order is entered. Accuracy is the whole point:
a confident wrong call costs more than an honest "even".

## What you get
The motion's entry in /Users/jeffnovel/RELAW/.task-tmp/briefs/index.json
(kind, court, title) and the text of the motion, the opposition and, when
filed, the reply (the `motionFile`, `oppositionFile`, `replyFile` paths).
Read all of them in full with the Read tool (in pages if long). Use no
other source about this case: no web search for the case, no news. You may
use what you know about the governing legal standard.

## How to decide
1. Name the legal standard the court applies (Rule 12(b)(6) plausibility,
   Rule 56 genuine dispute of material fact, the four preliminary-injunction
   factors, remand burden on the removing party, and so on) and who bears
   the burden.
2. For each argument the motion makes, weigh the opposition's answer and
   the reply. Courts often grant in part: if one count or one argument is
   clearly stronger than the rest, the call is "granted-in-part".
3. Base rates matter: most motions to dismiss are granted at least in part
   only when the complaint is thin; summary judgment is hard to win where
   facts are disputed; preliminary injunctions are an extraordinary remedy;
   unopposed or conceded points go to the movant.
4. Pick the band for "the motion is granted at least in part":
   conceded (95-99%), strong (80-90%), favorable (60-75%), even (30-40%),
   unfavorable (25-40%), weak (5-20%). Code sets the number from the band.
   Calls: granted or granted-in-part need conceded, strong or favorable;
   denied needs even, unfavorable or weak.

## What to return (JSON only, no prose)
{"id": "<the id>", "call": "granted" | "granted-in-part" | "denied",
 "band": "<band>", "summary": "<one sentence: the call and the main reason>",
 "reasons": [{"point": "<one sentence>", "quote": "<verbatim from the brief, 40-300 characters>", "source": "motion" | "opposition" | "reply"}]}
At least 3 reasons, at least one from the motion and one from the
opposition. Copy each quote character for character from the text file
(code rejects a quote it cannot find).

## Writing rules (the points and summary are published)
- Businesses and governments by name only. Never name an individual,
  lawyer, judge or witness; say "the guarantor", "the plaintiff's
  principal", "the court".
- No labels ("frivolous", "desperate"), no adjectives about the parties.
- Say what the briefs argue, attributed ("the lender argues ..."), never
  as fact.
- If you cannot read a brief in full, or the motion is not really
  dispositive, return {"id": "<the id>", "skip": "<reason>"}.
