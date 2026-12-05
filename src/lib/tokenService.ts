/**
 * Stream & Token helpers for RevonTech.
 * Legacy tweve.online token-sharing endpoints have been removed;
 * protected channels resolve 100% server-side via /api/afrozstream/*.
 */

export async function getCdnToken(): Promise<{ token: string; cdnHost: string }> {
  return { token: '', cdnHost: '' };
}

export function matchAfrozstreamChannelId(channelName?: string | null): string | null {
  const n = String(channelName || '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (!n) return null;
  if (n.includes('azam') && (n.includes('1') || n.includes('one hd'))) return 'AzamSports1HD';
  if (n.includes('azam') && n.includes('2')) return 'AzamSport2';
  if (n.includes('azam') && n.includes('3')) return 'AzamSport3';
  if (n.includes('azam') && n.includes('4')) return 'AzamSport4';
  if (n.includes('azam') && n.includes('5')) return 'AzamSport5';
  if (n === 'azam one' || n === 'azamone') return 'AzamOne';
  if (n === 'azam two' || n === 'azamtwo') return 'AzamTwo';
  if (n.includes('sinema') && n.includes('zetu')) return 'SinemaZetu';
  if (n === 'zbc 2' || n === 'zbc2') return 'ZBC2';
  if (n === 'zbc' || n === 'zbc tv' || n === 'zbctv') return 'ZBCTV';
  if (n === 'utv') return 'UTV';
  if (n.includes('wasafi')) return 'WasafiTV';
  if (n.includes('crown')) return 'CrownTV';
  if (n.includes('aljazeera') || n.includes('al jazeera')) return 'AlJazeera';
  if (n.includes('national geographic wild') || n === 'natgeo wild') return 'NatGeoWild';
  if (n.includes('africa news')) return 'AfricaNews';
  if (n.includes('bbc news')) return 'BBCNews';
  if (n.includes('tv3')) return 'TV3Sports';
  if (n === 'boing') return 'Boing';
  if (n === 'bcn') return 'BCN';
  if (n === 'foodies') return 'Foodies';
  if (n.includes('nina')) return 'NinaTV';
  if (n.includes('music box dance')) return 'MusicBoxDance';
  if (n.includes('mbc action')) return 'MBCAction';
  if (n === 'cgtn') return 'CGTN';
  if (n.includes('arise')) return 'AriseandShine';
  if (n.includes('colors')) return 'ColorsMena';
  return null;
}
