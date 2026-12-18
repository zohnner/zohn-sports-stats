# QB cadence ("At the line")

One file per QB in `content/nfl/cadence/`, named for the slug of his full name (`patrick-mahomes.json`). Each file is a list of **sightings**: one time a call was heard.

## Adding a sighting

1. Open the source and find the moment. For a video, note the seconds (`timestamp`) so the link opens there.
2. Write the call exactly as said. Do not tidy it into a call you expect.
3. Pick `confidence`:
   - `high`: you heard it clearly yourself (`heardBy` muse, claude or zohn).
   - `medium`: audible but noisy, or one reputable outlet's report (`heardBy: publication`). Shows as "Reported".
   - `low`: a lead (secondhand, or a transcript hit nobody has listened to). Never shown.
4. Add `meaning` only when a source says what the call means, with `meaningSource`.
5. Run `node tools/cadence/build-index.cjs --report` to see where each QB stands.

## Approving and publishing

After opening every high or medium source yourself:

```
node tools/cadence/approve.cjs patrick-mahomes
node tools/cadence/build-index.cjs
```

The card turns on site-wide only when 8 approved QBs have a high call from the current season. Before each season, re-check every current call: new coordinators often change cadence.

## Fields

`call`, `callType` (snap-word, dummy-count, audible, protection-id, alert, fake-out), `date`, optional `week`, `gameId` (ESPN), `team`, `opponent`, `sourceUrl`, `sourceKind` (team-video, broadcast-clip, article, interview, fan-tip), `sourceLabel`, optional `timestamp`, `heardBy`, `confidence`, optional `meaning` + `meaningSource`, `checked`, optional `note`. A file may list `retired` calls with the source that says they were dropped.
