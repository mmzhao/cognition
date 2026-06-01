# Superset Issue Candidates (for the Devin remediation demo)

Pulled live from `apache/superset` via the GitHub API on 2026-05-31, filtered for
**simple, well-scoped** issues that match the take-home brief (dependency upgrades,
code quality, bug fixes). Signals: `gfi` = `good first issue`, `🦾` = `ai-candidate`
(both maintainer-vetted as small / AI-suitable). `cN` = comment count.

> Note: no public CVE/vuln issues exist (Apache uses private advisories). For the
> "vulnerability" bucket, run a scanner (`npm audit` / `pip-audit`) at runtime; the
> dependency-compat items below are the security-adjacent stand-ins.

> Status: ✅ all 20 imported into `mmzhao/superset_cognition` as issues **#1–#20**
> (labeled `devin-fix` + `category:*` + `starter`×5). Pipeline opens PRs against the fork.
> Mapping: starter→#1,#6,#7,#11,#12 · deps→#1–#5 · code-quality→#6–#10 · bug→#11–#20.

## ⭐ Recommended starter 5 (highest success probability for the demo)
Small, clear, testable, and spanning all three categories:

| # | Title | Why |
|---|---|---|
| [#40406](https://github.com/apache/superset/issues/40406) | "Data error" title not wrapped in `t()` (not translatable) | gfi; one-line i18n fix, unambiguous |
| [#35089](https://github.com/apache/superset/issues/35089) | Rename "Subtotal" → "Subvalue" in Pivot Tables | gfi; trivial label rename |
| [#36189](https://github.com/apache/superset/issues/36189) | Percentage formatting wrong on very small numbers | gfi + 🦾; testable logic fix |
| [#35857](https://github.com/apache/superset/issues/35857) | BigQuery errors when text filters contain apostrophes | gfi; escaping bug, clear + testable |
| [#38658](https://github.com/apache/superset/issues/38658) | Upgrade Databricks SQLAlchemy version | dependencies:python; scoped version bump |

---

## Bucket A — Dependency upgrades / compatibility
| # | Title | Labels | Notes |
|---|---|---|---|
| [#38658](https://github.com/apache/superset/issues/38658) | Upgrade Databricks SQLAlchemy version | dependencies:python | ✅ scoped bump |
| [#35169](https://github.com/apache/superset/issues/35169) | Incompatibility with current `marshmallow` & `flask_limiter` | install:dependencies | dep compat |
| [#38310](https://github.com/apache/superset/issues/38310) | `apache-superset-core` build fails due to `sqlglot` incompatibility | install:dependencies | build/dep fix |
| [#39927](https://github.com/apache/superset/issues/39927) | Migrate to react-redux v8 w/ typed `AppDispatch` | frontend:refactor, dependencies:npm | ⚠ medium size |
| [#33162](https://github.com/apache/superset/issues/33162) | Make Superset compatible with `marshmallow>=4.0.0` | gfi, install:dependencies | ⚠ c46 — likely large/contentious |

## Bucket B — Code quality / cleanup / refactor
| # | Title | Labels | Notes |
|---|---|---|---|
| [#40406](https://github.com/apache/superset/issues/40406) | "Data error" title not wrapped in `t()` | gfi, i18n:general | ⭐ tiny, perfect starter |
| [#35089](https://github.com/apache/superset/issues/35089) | Rename "Subtotal" → "Subvalue" in Pivot Tables | gfi | simple rename |
| [#40401](https://github.com/apache/superset/issues/40401) | SQL Lab tab rename uses native `prompt()` not a modal | gfi, #bug:cosmetic | UI cleanup, clear |
| [#36530](https://github.com/apache/superset/issues/36530) | Histogram throws warning in logs (low priority) | gfi | warning cleanup, low risk |
| [#24290](https://github.com/apache/superset/issues/24290) | `supersetCanCSV` property naming could be better | gfi, risk:breaking-change | ⚠ breaking change |

## Bucket C — Well-scoped bug fixes (code-quality adjacent; ideal Devin work)
| # | Title | Labels | Notes |
|---|---|---|---|
| [#35857](https://github.com/apache/superset/issues/35857) | BigQuery errors on apostrophes in text filters | gfi | ⭐ escaping bug, testable |
| [#36189](https://github.com/apache/superset/issues/36189) | Percentage formatting wrong on very small numbers | gfi, 🦾 | ⭐ ai-candidate |
| [#33206](https://github.com/apache/superset/issues/33206) | Incorrect filtering for numeric values w/ different decimal precision | gfi | logic bug, testable |
| [#35833](https://github.com/apache/superset/issues/35833) | Dropdown menu shows 2 scroll bars | gfi, #bug:cosmetic | CSS fix |
| [#33737](https://github.com/apache/superset/issues/33737) | "Show chart description" cuts off heatmap x-axis | gfi, cosmetic, regression | scoped |
| [#31033](https://github.com/apache/superset/issues/31033) | Inconsistent default padding for different charts | gfi, cosmetic | styling consistency |
| [#40432](https://github.com/apache/superset/issues/40432) | "Undefined" shown as metric value in "View as Table" | gfi | display bug |
| [#37892](https://github.com/apache/superset/issues/37892) | Time-series Table sorting always uses first column (v6 regression) | gfi, regression | sorting bug |
| [#35853](https://github.com/apache/superset/issues/35853) | Line chart skips intermediate categories when x-axis is string | gfi | data-handling bug |
| [#36325](https://github.com/apache/superset/issues/36325) | X-Axis Label Interval "All" doesn't work on timeseries | gfi | scoped |

## Bonus — other `🦾 ai-candidate` issues (maintainer-flagged AI-suitable)
| # | Title | Labels |
|---|---|---|
| [#36406](https://github.com/apache/superset/issues/36406) | Same color picked twice when no `map_label_colors` | dashboard:colors, 🦾 |
| [#35285](https://github.com/apache/superset/issues/35285) | Can't set theme for Embedded Dashboard | global:theming, embedded, 🦾 |
| [#34667](https://github.com/apache/superset/issues/34667) | Filtering broken with tabs + auto-refresh present | dashboard:tab/refresh, 🦾 |
| [#35068](https://github.com/apache/superset/issues/35068) | Schema cache timeout: supported values? | data:databases, 🦾 |

## Selection guidance
- **Best for a reliable demo:** the starter 5 + the gfi bug fixes in Bucket C. Small, clear, testable.
- **Avoid for the demo:** SIP/architecture proposals (e.g. #39209 Redux→Zustand) and open-ended tech-debt
  (e.g. #39890 React 18 concurrent features) — too large/ambiguous for a clean autonomous run.
- **Flag/caution:** #33162 (c46, likely large), #24290 (breaking change), #39927 (medium).
- **Comment count heuristic:** very high `cN` on old issues often = contentious or stale; prefer recent + low-comment.
