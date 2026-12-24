import {it,expect} from 'vitest';
import {changedPaths,datesFor} from './search-release.mjs';
import {sitePages,sitemapXml} from '../site-pages.mjs';
it('dates are page-specific and do not regress below the editorial baseline',()=>{
  const dates=datesFor(sitePages,file=>file.endsWith('contact.html')?'2026-12-30':'2026-12-01');
  expect(dates['/site/contact.html']).toBe('2026-12-30');
  expect(dates['/']).toBe(sitePages[0].lastmod);
  expect(sitemapXml(dates).match(/2026-12-30/g)).toHaveLength(1);
  // A sign-in change in google-entry.mjs does not date the home.
  expect(datesFor(sitePages,()=>'2027-01-01')['/en/']).toBe(sitePages[1].lastmod);
  expect(()=>datesFor(sitePages,()=>'' )).toThrow(/history/);
});
it('notifies only listed public paths, including both dynamic homes',()=>{
  const changed=file=>changedPaths(sitePages,new Set([file]));
  expect(changed('web/accounts.mjs')).toEqual([]);
  expect(changed('web/google-entry.mjs')).toEqual(['/','/en/']);
  expect(changed('web/public/site/en/guides.html')).toEqual(['/en/guides']);
  expect(changed('web/site-pages.mjs')).toEqual(['/','/en/']);
});
