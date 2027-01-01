# bench: does a Claude Code plugin save tokens here?

Runs real tasks of this repo in headless Claude Code sessions, with the plugin and without it, and
compares cost, tokens, time, size of the change and whether the work is right. Made for ponytail
(card #52); card #37 can use it for graphify.

## Result for ponytail 5.4.0 (2026-12-31, Claude Code 2.1.358)

**Limit it: leave it off by default, as it is now, and don't turn on `full` to save tokens.**

162 runs: 3 tasks × Haiku 5.5, Sonnet 5.6 and Opus 5.6 × medium and high effort × 3 arms × 3 runs, $41.23 at
list prices.

| against the plugin disabled | installed, `off` | `full` | its README says for `full` |
|---|---|---|---|
| cost | 0% (-5 to +4) | **+5%** (0 to +10) | -26% |
| all tokens | +1% (-5 to +7) | **+9%** (+1 to +17) | -45% |
| output tokens | -3% (-6 to +1) | +1% (-4 to +5) | |
| time | +1% (-4 to +6) | +1% (-4 to +6) | -41% |
| lines of code added | -8% (-11 to -4) | -11% (-17 to -7) | -53% |
| passed | 54 of 54 | 53 of 54 | |

Disabled passed 54 of 54. In brackets: the 95% interval.

- `full` costs most where the work is small: +18% (+10 to +26) on the small fix. On the feature it is -5%
  (-15 to +2) and on the clean-up +4% (-3 to +11): no clear difference. By model: Opus +6% (+3 to +10), Sonnet +4%
  (-2 to +9), Haiku +5% (-7 to +17).
- The extra is its rules and code map (about 5,000 characters here), which every turn reads again. What it
  saves in code is too little to pay for that.
- Installed but `off` costs nothing that can be measured: its list of skills is about 650 tokens in a session.
  So there is no need to remove it if its audit or review is of use; if not, removing it loses nothing.

What this doesn't say:
- With 3 runs in a cell the intervals are somewhat too narrow. The +5% is at the edge of no difference; that
  there is no saving near the promised 26% is certain for these tasks.
- Each run is one prompt and at most some minutes. Long sessions, subagents and the audit and review skills
  were not measured.
- The user's own `CLAUDE.md` ("Working economically") was there in every arm, and already asks for part of what
  ponytail does. In a setup without it, ponytail may have more to save.
- The code was judged by tests, not read for quality.

All tables: `python3 bench/run.py report`. One line a run: `results.jsonl`.

## Method

1. **Tasks** (`tasks.py`, `hidden/`): three changes this repo really got later, all started from `af72824`: a small
   fix, a feature with tests, a clean-up. The workspace is a repo of one commit, so the later solution isn't in it.
   The prompt names every behaviour that the hidden tests check.
2. **Arms**: plugin disabled, plugin on with mode `off`, plugin on with mode `full`. Two arms are not enough:
   "off" still lists the skills. Each run is checked for having the skills and the rules its arm should have, and no others.
3. **Same for all arms**: the user's `CLAUDE.md`, skills and settings. Left out: hooks (they would put the runs on
   the board and in the sidebar) and the default model and effort, which each run sets.
4. **Sandbox** (`sandbox.sh`): home is read-only except `~/.claude`; other projects, installed mods, transcripts and
   the plugin's state are hidden, so that no run finds a solution or changes the state of another or of a live session.
5. **Order**: a full round of all cells before the next one, shuffled, so that time of day hits all arms alike.
6. **Judging**: the run's own test suite, then the original suite and the hidden tests. All must pass. What fails is
   tried once more, because some tests here wait for file events. kanban's Python tests run only if kanban changed.
7. **Numbers**: tokens and cost are those of `claude -p`, subagents included. Arms are compared inside a cell as
   ratios and joined by geometric mean; the interval is a bootstrap inside the cells.
8. **Limits**: each result is saved as it comes, so a restart does only what is missing. No run starts once a usage
   window is at 92%; a run that a limit cuts off is thrown away and run again.

Four runs that first failed were valid solutions that a hidden test was too strict for. Read every failure before believing
it, correct the test, and use `rejudge`: it needs no new session.

```sh
python3 bench/run.py selftest            # hidden tests fail on the start and pass on the real change; free
python3 bench/run.py run --workers 5     # what results.jsonl doesn't have yet
python3 bench/run.py rejudge             # the failed runs again, from ~/.cache/skill-bench/raw
python3 bench/run.py report
```

## For another plugin or skill

- Move `results.jsonl` away: a run that is in it isn't run again.
- In `run.py`, change `PLUGIN`, `ARMS`, what `settings()` writes, and the check that follows "The arm must be what it
  says". A skill such as graphify is no plugin: set it in `skillOverrides` there. What it needs on disk (graphify's
  graph) has to be made in `workspace()`, and its cost counted.
- In `sandbox.sh`, hide whatever state it keeps in `~/.claude`.
- The three tasks can stay, but a tool that helps to find things in code also needs one where finding is the work.
- A usage window is the real price: the 162 runs took about one and a half 5-hour windows.
