import {it,expect} from 'vitest';
import {changedPaths,datesFor} from './search-release.mjs';
import {sitePages,sitemapXml} from '../site-pages.mjs';
it('dates are page-specific and do not regress below the editorial baseline',()=>{
  const dates=datesFor(sitePages,file=>file.endsWith('contact.html')?'2026-12-23':'2026-12-01');
  expect(dates['/site/contact.html']).toBe('2026-12-23');
  expect(dates['/']).toBe(sitePages[0].lastmod);
  expect(sitemapXml(dates).match(/2026-12-23/g)).toHaveLength(1);
  expect(()=>datesFor(sitePages,()=>'' )).toThrow(/history/);
});
it('notifies only listed public paths, including both dynamic homes',()=>{
  const changed=file=>changedPaths(sitePages,new Set([file]));
  expect(changed('web/accounts.mjs')).toEqual([]);
  expect(changed('web/google-entry.mjs')).toEqual(['/','/en/']);
  expect(changed('web/public/site/en/guides.html')).toEqual(['/en/guides']);
  expect(changed('web/site-pages.mjs')).toHaveLength(sitePages.length);
});
