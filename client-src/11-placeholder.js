// Clearly labelled phase-three / phase-four placeholder pages. They contain no
// fake data and no interactive controls beyond navigating to available pages.

const PLACEHOLDER_DEFS = {
  graph: {
    icon: IconGraph,
    titleKey: 'placeholder.graph.title',
    phaseKey: 'placeholder.graph.phase',
    descKey: 'placeholder.graph.desc',
  },
  assistant: {
    icon: IconAssistant,
    titleKey: 'placeholder.assistant.title',
    phaseKey: 'placeholder.assistant.phase',
    descKey: 'placeholder.assistant.desc',
  },
  review: {
    icon: IconReview,
    titleKey: 'placeholder.review.title',
    phaseKey: 'placeholder.review.phase',
    descKey: 'placeholder.review.desc',
  },
};

function PlaceholderPage(props) {
  const t = useT();
  const def = PLACEHOLDER_DEFS[props.view] || PLACEHOLDER_DEFS.graph;
  const Icon = def.icon;
  return h(
    'div',
    { className: 'pkh-page' },
    h(
      'div',
      { className: 'pkh-page-inner' },
      h(
        'header',
        { className: 'pkh-page-head' },
        h(
          'div',
          null,
          h('h1', { className: 'pkh-h1' }, t(def.titleKey)),
          h('p', { className: 'pkh-sub' }, t(def.phaseKey)),
        ),
      ),
      h(
        'section',
        { className: 'pkh-card pkh-placeholder' },
        h('div', { className: 'pkh-placeholder-icon' }, h(Icon, { size: 26 })),
        h('span', { className: 'pkh-chip pkh-placeholder-phase' }, t(def.phaseKey)),
        h('h2', { className: 'pkh-placeholder-title' }, t(def.titleKey)),
        h('p', { className: 'pkh-placeholder-desc' }, t(def.descKey)),
        h('div', { className: 'pkh-placeholder-notice' }, h(IconInfo, { size: 16 }), h('span', null, t('placeholder.notice'))),
        h('p', { className: 'pkh-hint' }, t('placeholder.planNote')),
        h(
          'div',
          { className: 'pkh-placeholder-available' },
          h('span', { className: 'pkh-placeholder-available-title' }, t('placeholder.available')),
          h('p', { className: 'pkh-hint' }, t('placeholder.availableDesc')),
          h(
            'div',
            { className: 'pkh-form-actions' },
            h(
              Button,
              { icon: h(IconLibrary, { size: 15 }), onClick: props.onOpenLibrary },
              t('placeholder.goLibrary'),
            ),
            h(
              Button,
              { icon: h(IconCategories, { size: 15 }), onClick: props.onOpenCategories },
              t('placeholder.goCategories'),
            ),
          ),
        ),
      ),
    ),
  );
}
