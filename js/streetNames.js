// Grid lines use final world coordinates. Adjacent districts share names
// where the same street continues across a district boundary.
const sunnyvale = {
  ns: ['Cedar', 'Orchard', 'Meadow', 'Willow', 'Cypress', 'Oak', 'Rose', 'Pine',
    'Elm', 'Maple', 'Main', 'Cove', 'Sunrise'],
  ew: ['Bay', 'Garden', 'Market', 'Park', 'Church', 'Hill', 'Lake', 'Mill',
    'Birch', 'Spruce', 'Aspen', 'Fir', 'Creek', 'Summit']
};
const eastgate = {
  ns: ['Gateway', 'Copper', 'Foundry', 'Quarry'],
  ew: ['Exchange', 'Forge', 'Foundry Park', 'Brick', 'Granite', 'Kiln']
};
const tokyo = {
  ns: ['Sakura', 'Hikari', 'Shibuya', 'Aoi', 'Kanda', 'Ueno'],
  ew: ['Nishi', 'Asahi', 'Kiku', 'Sora', 'Hana', 'Yuki', 'Mori', 'Koi',
    'Tsuki', 'Kumo', 'Shin', 'Mizu', 'Hoshi']
};
const losAura = {
  ns: ['Palm', 'Beverly', 'Violet', 'Westgate', 'Belmont', 'Hawthorne', 'Grove',
    'Vista', 'Sunset', 'Broadway', 'Calder', 'Grand', 'Regent', 'Civic', 'Fountain',
    'Admiral', 'Aviation', 'Ocean', 'Marina', 'Canal', 'Dock', 'Pacific', 'Pier',
    'Beacon', 'Seaward', 'Anchor', 'Mariner', 'Shipyard', 'Tide', 'Harbor', 'Wharf',
    'Breakwater', 'Seaport', 'Oceanview', 'Terminal', 'Coast', 'Lighthouse'],
  ew: ['Boardwalk', 'Pier', 'Oceanfront', 'Melrose', 'Sunset', 'Coral', 'Bayside',
    'Plaza', 'Harbor', 'Pacific', 'Rodeo', 'Broadway', 'Central', 'Magnolia',
    'Seaside', 'Marina', 'Vista', 'Parkside', 'Airfield', 'Port', 'Seaview',
    'Admiralty', 'Northgate', 'Anchor', 'Dockside', 'Canyon', 'Hillside', 'College']
};

const routes = {
  'rd/i88': 'I-88 Interstate', 'rd/hills': 'Aura Hills Drive',
  'rd/desert_hwy': 'Route 40', 'rd/desert_fwy_ew': 'Desert Freeway',
  'rd/desert_fwy_forest': 'Desert Freeway', 'rd/desert_fwy_split': 'Redrock Parkway',
  'rd/lodge_ramp': 'Ski Lodge Drive', 'rd/lodge_drive': 'Ski Lodge Drive',
  'br/frost': 'Frostpine Loop Road', 'br/woods': 'Forest Road',
  'br/aura_1': 'South Fork Bridge', 'br/aura_2': 'North Fork Bridge',
  'br/jg_jade': 'Jade Crossing', 'br/jg_main': 'Route 40', 'rd/jg_route40': 'Route 40',
  'rd/wb_main': 'Westbank Avenue', 'rd/boardwalk': 'Boardwalk Street',
  'rd/lax_curb': 'Terminal Drive', 'rd/lax_access': 'Airport Way',
  'rd/nuclear_access': 'Reactor Road', 'rd/eg_coast': 'Coast Road',
  'rd/eg_redrock': 'Redrock Road', 'rd/eg_base': 'Garrison Drive', 'rd/eg_link40': 'Route 40',
  'rd/la_nsub1_lane1': 'Wisteria Court', 'rd/la_nsub1_court': 'Wisteria Court',
  'rd/la_nsub1_lane2': 'Aster Lane', 'rd/la_nsub2_lane1': 'Linden Court',
  'rd/la_nsub2_court': 'Linden Court', 'rd/la_nsub2_lane2': 'Holly Lane',
  'ah/hospital_access': 'Mercy Drive', 'ah/hospital_parking': 'Hospital Way',
  'rd/sv_cull': 'Enclave Court', 'rd/sv_cull_w': 'Westglen Court', 'rd/sv_cull_e': 'Eastgate Court'
};
const hills = ['Boardwalk', 'Magnolia', 'Hillside', 'Larkspur', 'Cypress', 'Redwood',
  'Mulholland', 'Sierra', 'Laurel', 'Ridge', 'Pacific', 'Juniper', 'Canyon', 'Palisade',
  'Summit', 'Highland', 'Foothill'];
const west = ['Rockwell', 'Shelby', 'Harding', 'Fremont', 'Lincoln', 'Madison', 'Adams', 'Grant', 'Roosevelt'];
const upper = ['Crown', 'Belfry', 'Abbey', 'Chapel', 'Steeple'];
const stems = ['Ash', 'Blue', 'Briar', 'Clear', 'Cold', 'Deer', 'East', 'Fair', 'Fox', 'Gold',
  'Green', 'High', 'Iron', 'Long', 'North', 'Oak', 'Pine', 'Red', 'River', 'Rose', 'Silver',
  'South', 'Spring', 'Stone', 'Sunny', 'West', 'White', 'Wild', 'Wind', 'Wood'];
const endings = ['wood', 'brook', 'field', 'crest', 'dale', 'view', 'vale', 'mont', 'ridge', 'haven'];

function localName(index, suffix) {
  const stem = stems[index % stems.length];
  const ending = endings[Math.floor(index / stems.length) % endings.length];
  return stem + ending + ' ' + suffix;
}

// Survey paths can split an alley at each driveway. Carry its name through
// the split when the next segment continues in the same direction.
function nameAlleys(roads) {
  const ends = new Map();
  let count = 0;
  for (const row of roads) {
    if (row.name !== 'Service lane' && row.name !== "Mont' Aura street") continue;
    const suffix = row.name === 'Service lane' ? 'Alley' : 'Lane';
    const links = [[row.pts[0],row.pts[1]], [row.pts.at(-1),row.pts.at(-2)]].map(([p,q]) => {
      const dx = q[0]-p[0], dz = q[1]-p[1], length = Math.hypot(dx,dz);
      return {key:p.join(','), dx:dx/length, dz:dz/length};
    });
    let name;
    for (const link of links) {
      const match = ends.get(link.key)?.find(other =>
        other.suffix === suffix && link.dx*other.dx + link.dz*other.dz < -.92);
      if (match) {
        name = match.name;
        break;
      }
    }
    row.name = name ?? localName(count++,suffix);
    for (const link of links) {
      const list = ends.get(link.key) || [];
      list.push({...link,suffix,name:row.name});
      ends.set(link.key,list);
    }
  }
}

export function nameStreets(roads, placements) {
  nameAlleys(roads);
  const grids = new Map();
  const district = row => row.id.startsWith('rd/la_') ? losAura : row.id.startsWith('rd/jx_')
    ? tokyo : row.id === 'rd/eg_grid' ? eastgate : sunnyvale;
  for (const area of [sunnyvale, eastgate, losAura, tokyo]) {
    const lines = {};
    grids.set(area, lines);
    for (const axis of ['ns', 'ew']) {
      const coords = roads.filter(r => district(r) === area).flatMap(r => r[axis]?.at || []);
      const ordered = [...new Set(coords)].sort((a, b) => a - b);
      if (area === sunnyvale && axis === 'ew') ordered.reverse();
      const suffix = axis === 'ns' ? ' Avenue' : ' Street';
      lines[axis] = new Map(ordered.map((c, i) => [c, area[axis][i] + suffix]));
    }
  }
  const street = (area, axis, c) => grids.get(area)[axis].get(c);
  for (const row of [...roads, ...placements.filter(r => r.prefab === 'road_run')]) {
    const { id } = row;
    if (row.prefab === 'road_grid') {
      for (const axis of ['ns', 'ew']) {
        if (row[axis]) row[axis].names = row[axis].at.map(c => street(district(row), axis, c));
      }
      continue;
    }
    if (row.prefab === 'runway') continue;
    const index = Number(id.split('_').at(-1));
    if (routes[id]) row.name = routes[id];
    else if (id.startsWith('rd/la_hills_')) {
      row.name = index < 3 ? street(losAura, 'ew', row.pts.at(-1)[1])
        : index < hills.length ? hills[index] + ' Boulevard'
        : localName(index - hills.length, row.bulb ? 'Court' : 'Drive');
    } else if (id.startsWith('rd/wh_')) row.streetName = west[index] + ' Avenue';
    else if (row.name === 'Upper City street') row.name = upper[index] + ' Street';
    else if (row.name === 'Cabin driveway') row.name = localName(Math.abs(index), 'Trail');
    else if (id.startsWith('rd/eg_cross_')) row.name = street(sunnyvale, 'ew', index);
    else if (id === 'rd/eg_link') row.name = street(eastgate, 'ns', row.pts[0][0]);
    else if (id.startsWith('rd/desert_link_')) row.name = street(sunnyvale, 'ew', row.at[1]);
    else if (id.startsWith('rd/la_link')) row.name = street(losAura, 'ew', row.at[1]);
    else if (id.startsWith('rd/wb_x')) row.name = 'Westbank ' + (Math.round((row.at[1] - 1380) / 60) + 1) + ' Street';
    else if (id.startsWith('rd/jx_lane_')) row.name = localName(index, 'Lane');
  }
}
