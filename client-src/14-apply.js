// Module factory surface: the main slot page wrapper, the sidebar icon and the
// apply() that registers slot contributions, locale dictionaries and the client.

function PkhPage(props) {
  const t = typeof props.t === 'function' ? props.t : function fallbackTranslate(key) { return key; };
  const api = props.pkhApi && typeof props.pkhApi.call === 'function' ? props.pkhApi : createApi(null);
  return h(TContext.Provider, { value: t }, h(App, { ...props, t, pkhApi: api }));
}

function apply(ctx) {
  const t = ctx && ctx.locale && typeof ctx.locale.bind === 'function'
    ? ctx.locale.bind(NS)
    : function fallbackTranslate(key) { return key; };

  if (ctx && ctx.locale && typeof ctx.locale.register === 'function') {
    const registerDictionaries = () => ctx.locale.register(NS, { zh, en });
    if (typeof ctx.effect === 'function') {
      ctx.effect(registerDictionaries, 'personal-knowledge-hub: locale dictionaries');
    } else {
      registerDictionaries();
    }
  }

  const api = createApi(ctx);

  if (ctx && ctx.slots && typeof ctx.slots.inject === 'function' && typeof ctx.slots.register === 'function') {
    ctx.slots.inject('sidebar.panellist', () =>
      ctx.slots.register(
        {
          name: 'sidebar.panellist',
          id: PANEL_ID,
          order: 20,
          label: () => t('app.panel'),
          locale: NS,
        },
        PkhSidebarIcon,
      ),
    );
    ctx.slots.inject('main', () =>
      ctx.slots.register(
        {
          name: 'main',
          key: PANEL_ID,
          locale: NS,
          inject: () => ({ pkhApi: api }),
        },
        PkhPage,
      ),
    );
  }
}
