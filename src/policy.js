const STAGE_ORDER = [
  'registered',
  'planted',
  'growing',
  'harvested',
  'stored',
  'in_transit',
  'at_market',
  'sold',
];

const ROLE_STAGES = {
  farmer: ['planted', 'growing', 'harvested'],
  supplier: ['stored', 'in_transit'],
  market: ['at_market', 'sold'],
  admin: ['planted', 'growing', 'harvested', 'stored', 'in_transit', 'at_market', 'sold'],
};

function allowedStages(role, current) {
  const currentIndex = STAGE_ORDER.indexOf(current);
  if (currentIndex < 0) return [];
  return (ROLE_STAGES[role] || []).filter((stage) => {
    const index = STAGE_ORDER.indexOf(stage);
    if (index < currentIndex) return false;
    if (index === currentIndex) {
      return stage === 'growing' || stage === 'stored' || stage === 'in_transit';
    }
    if (stage === 'harvested' && (current === 'planted' || current === 'growing')) return true;
    return index === currentIndex + 1;
  });
}

module.exports = { STAGE_ORDER, ROLE_STAGES, allowedStages };
