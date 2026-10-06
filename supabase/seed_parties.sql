-- The parties on a Nigerian ballot.
--
-- These are the fifteen that appear as columns on the ward workbooks for Bayelsa State, in the same
-- alphabetical order the sheets use. Acronyms and full names are INEC's own rendering, taken from
-- their live register of political parties (https://inecnigeria.org/parties). A few spellings differ
-- from what the press uses and INEC's is the one that matters when a sheet is reconciled:
--
--   * `A`   is Accord, not "Accord Party"
--   * `AA`  is Action Alliance — not AAC, which is the separate African Action Congress
--   * `ADP` is Action *Democratic* Party; sources that print "African Democratic Party" are wrong,
--           and ADC (African Democratic Congress) is a different party again
--   * `YPP` is Young Progressives Party
--
-- INEC had 18 registered parties at the 2023 general election, so these fifteen are a subset; the
-- register has since grown to 22. A workbook column that is not one of these is a party that has not
-- been set up yet, and the importer refuses the file rather than dropping its votes.
--
-- About `color`: no Nigerian party publishes a formal hex palette. These are the dominant non-white
-- colours sampled from each party's own logo as published on INEC's register, so they match the
-- artwork rather than a brand spec — good enough to key a chart on, but not authoritative. Four of
-- them (A, NRM, APGA, SDP) are bright yellows and golds that nearly disappear as a bar on a white
-- background, which is why the chart components put a hairline stroke on every bar and show the
-- acronym beside the swatch: colour is never the only thing carrying the meaning.
--
-- `logo_url` is deliberately not touched here. Logos are uploaded through the admin Parties page
-- into the public `party-logos` bucket rather than committed to the repository — the party marks are
-- third-party trademarks, the repo is public, and the app's own upload form warns "Only upload logos
-- you have permission to use". Re-running this file therefore updates names and colours without
-- wiping a logo an admin has already set.

insert into parties (acronym, name, color) values
  ('A',    'Accord',                          '#E0CF33'),
  ('AA',   'Action Alliance',                 '#0692DA'),
  ('ADC',  'African Democratic Congress',     '#069808'),
  ('ADP',  'Action Democratic Party',         '#E22807'),
  ('APM',  'Allied Peoples Movement',         '#1676BF'),
  ('APGA', 'All Progressives Grand Alliance', '#FDF204'),
  ('APC',  'All Progressives Congress',       '#53A035'),
  ('NRM',  'National Rescue Movement',        '#EBB905'),
  ('PRP',  'Peoples Redemption Party',        '#F74903'),
  ('LP',   'Labour Party',                    '#D60804'),
  ('NNPP', 'New Nigeria Peoples Party',       '#029242'),
  ('PDP',  'Peoples Democratic Party',        '#039051'),
  ('SDP',  'Social Democratic Party',         '#F69005'),
  ('YPP',  'Young Progressives Party',        '#D52A29'),
  ('ZLP',  'Zenith Labour Party',             '#59A824')
on conflict (acronym) do update
  set name = excluded.name,
      color = excluded.color;

select acronym, name, color from parties order by acronym;
