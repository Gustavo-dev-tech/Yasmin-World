  /**
   * Material de fachada procedural (janelas em coordenadas locais da caixa instanciada).
   * kind: 'glass' | 'office' | 'brick' | 'podium' | 'house'
   */
  _facadeMaterial(kind) {
    const presets = {
      glass: { color: GLASS_TOWER_COLOR, roughness: 0.55, metalness: 0.15 },
      office: { color: OFFICE_COLOR, roughness: 0.9, metalness: 0.02 },
      brick: { color: BRICK_COLOR, roughness: 0.92, metalness: 0.0 },
      podium: { color: PODIUM_COLOR, roughness: 0.6, metalness: 0.1 },
      house: { color: HOUSE_COLOR, roughness: 0.88, metalness: 0.0 },
    };
    const p = presets[kind];
    const material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: p.roughness, metalness: p.metalness });
    this._attachCityShader(material, {
      uniforms: { uNight: this._nightU },
      sharedDeclGLSL: FACADE_SHARED,
      fragmentDeclGLSL: FACADE_FRAGMENT_DECL,
      vertexExtra: FACADE_VERTEX,
      cacheKey: `city_facade_${kind}_v1`,
      fragmentColorExtra: p.color,
      fragmentRoughnessExtra: FACADE_ROUGHNESS,
      fragmentEmissiveExtra: FACADE_EMISSIVE,
    });
    return material;
  }

  /** Parede lisa (garagem, platibanda, chaminé): sem janelas. */
  _plainMaterial(roughness = 0.9, metalness = 0.0) {
    return new THREE.MeshStandardMaterial({ color: 0xffffff, roughness, metalness });
  }

