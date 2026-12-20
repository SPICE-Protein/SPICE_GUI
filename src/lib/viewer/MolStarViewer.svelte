<script lang="ts">
  // Mol* is embedded as a viewport, following spd_front's createPluginUI
  // integration. The stock four-pane layout is disabled because this component
  // already lives inside the protein workbench.
  import { onMount } from 'svelte';
  import { backend } from '$lib/backend/api';
  import { pdbFromCoords } from '$lib/backend/preprocess';
  import { pushToast } from '$lib/ui/toast.svelte.ts';
  import * as m from '$lib/paraglide/messages.js';
  import { currentLocale } from '$lib/i18n.svelte.ts';
  import { Download, RefreshCw } from 'lucide-svelte';

  let {
    coordsData = null,
    pdbText = null,
    rep = $bindable('auto'),
    highlightRange = null as { start: number; end: number } | null,
    onResidueHover = null as ((idx: number | null) => void) | null,
    pockets = [] as any[],
    selectedPocketId = null as number | null,
    advancedFeatures = null as any | null,
  } = $props<{
    coordsData: { seq: string; coords: number[] } | null;
    pdbText: string | null;
    rep?: string;
    highlightRange?: { start: number; end: number } | null;
    onResidueHover?: ((idx: number | null) => void) | null;
    pockets?: any[];
    selectedPocketId?: number | null;
    advancedFeatures?: any | null;
  }>();

  let container = $state<HTMLDivElement | null>(null);
  let plugin: import('molstar/lib/mol-plugin-ui/context').PluginUIContext | null = null;
  let structure: any = null;
  let ready = $state(false);
  let loading = $state(false);
  let error = $state<string | null>(null);
  let exporting = $state(false);
  let generation = 0;

  const PAPER_CHAIN_COLORS = [
    0x4f9d9a, 0xd8a24a, 0xc76d7c, 0x7188b8,
    0x8fa35a, 0x8e6fa8, 0xc9a66b, 0x9aa0a6
  ];

  function isFullStructure() {
    return !!pdbText;
  }

  function effectiveRep() {
    const defaultRep = isFullStructure() ? 'cartoon' : 'trace';
    return rep === 'auto' ? defaultRep : rep;
  }

  function applyPublicationStyle(ctx: import('molstar/lib/mol-plugin-ui/context').PluginUIContext) {
    ctx.canvas3d?.setProps({
      cameraFog: { name: 'off', params: {} },
      renderer: {
        backgroundColor: 0xffffff as any,
        exposure: 1,
        ambientColor: 0xffffff as any,
        ambientIntensity: 0.55,
        light: [
          { inclination: 140, azimuth: 320, color: 0xffffff as any, intensity: 0.75 },
          { inclination: 70, azimuth: 40, color: 0xffffff as any, intensity: 0.25 }
        ]
      },
      postprocessing: {
        enabled: true,
        occlusion: {
          name: 'on',
          params: {
            samples: 64,
            multiScale: { name: 'off', params: {} },
            radius: 4.5,
            bias: 0.9,
            blurKernelSize: 15,
            blurDepthBias: 0.5,
            resolutionScale: 1,
            color: 0x000000,
            transparentThreshold: 0.4
          }
        },
        outline: {
          name: 'on',
          params: { scale: 1.5, threshold: 0.4, color: 0x3f3f46, includeTransparent: true }
        },
        shadow: { name: 'off', params: {} },
        bloom: { name: 'off', params: {} }
      }
    });
  }

  async function ensurePlugin() {
    if (plugin || !container) return;
    try {
      const [{ createPluginUI }, { renderReact18 }, { DefaultPluginUISpec }] = await Promise.all([
        import('molstar/lib/mol-plugin-ui'),
        import('molstar/lib/mol-plugin-ui/react18'),
        import('molstar/lib/mol-plugin-ui/spec')
      ]);
      await import('molstar/lib/mol-plugin-ui/skin/light.scss');

      const spec = DefaultPluginUISpec();
      const ctx = await createPluginUI({
        target: container,
        render: renderReact18,
        spec: {
          ...spec,
          components: {
            ...spec.components,
            controls: { top: 'none', left: 'none', right: 'none', bottom: 'none' },
            hideTaskOverlay: true,
            disableDragOverlay: true
          }
        }
      });

      const { PluginConfig } = await import('molstar/lib/mol-plugin/config');
      ctx.config.set(PluginConfig.Viewport.ShowExpand, false);
      ctx.config.set(PluginConfig.Viewport.ShowScreenshotControls, false);
      ctx.config.set(PluginConfig.Viewport.ShowControls, false);
      applyPublicationStyle(ctx);
      plugin = ctx;

      const { StructureElement } = await import('molstar/lib/mol-model/structure');
      plugin.behaviors.interaction.hover.subscribe((event: any) => {
        const loci = event?.current?.loci;
        if (!loci || !StructureElement.Loci.is(loci)) {
          onResidueHover?.(null);
          return;
        }
        const location = StructureElement.Loci.getFirstLocation(loci);
        const authSeqId = location ? (StructureElement.Location as any).auth_seq_id(location) : 0;
        onResidueHover?.(authSeqId > 0 ? authSeqId - 1 : null);
      });

      ready = true;
    } catch (e) {
      error = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
    }
  }

  async function applyRepresentation() {
    if (!plugin || !structure) return;
    const R: any = plugin.builders.structure.representation;
    const kind = effectiveRep();
    const color = isFullStructure() ? 'chain-id' : 'rainbow';
    try {
      if (kind === 'trace') {
        await R.addRepresentation(structure, {
          type: 'polymer-trace', color,
          typeParams: { lineSizeAttenuation: false }
        });
        await R.addRepresentation(structure, {
          type: 'spacefill', color,
          sizeParams: { sizeFactor: 0.5 }
        });
      } else if (kind === 'spacefill' || kind === 'ballstick') {
        await R.addRepresentation(structure, { type: kind, color });
      } else {
        await R.addRepresentation(structure, { type: kind, color });
      }
    } catch (e) {
      console.warn('Mol* representation failed', e);
    }
  }

  async function loadStructure() {
    const ctx = plugin;
    if (!ctx || !ready) return;
    const text = pdbText ?? (coordsData ? pdbFromCoords(coordsData.seq, coordsData.coords) : null);
    if (!text) {
      structure = null;
      await ctx.clear();
      return;
    }

    const ticket = ++generation;
    loading = true;
    error = null;
    try {
      await ctx.clear();
      if (ticket !== generation) return;
      const format = text.includes('_atom_site.') || text.trimStart().startsWith('data_') ? 'mmcif' : 'pdb';
      const data = await ctx.builders.data.rawData({ data: text });
      const trajectory = await ctx.builders.structure.parseTrajectory(data, format);
      const model = await ctx.builders.structure.createModel(trajectory);
      structure = await ctx.builders.structure.createStructure(model);
      await applyRepresentation();
      ctx.managers.camera.reset();
      await applyHighlight();
    } catch (e) {
      if (ticket === generation) error = e instanceof Error ? e.message : String(e);
    } finally {
      if (ticket === generation) loading = false;
    }
  }

  async function applyHighlight() {
    if (!plugin || !structure || !highlightRange) {
      plugin?.managers.interactivity.lociHighlights?.clearHighlights?.();
      return;
    }
    try {
      const [{ MolScriptBuilder: MS }, { Script }, { StructureSelection }] = await Promise.all([
        import('molstar/lib/mol-script/language/builder'),
        import('molstar/lib/mol-script/script'),
        import('molstar/lib/mol-model/structure')
      ]);
      const start = Math.min(highlightRange.start, highlightRange.end);
      const end = Math.max(highlightRange.start, highlightRange.end);
      const query = MS.struct.generator.atomGroups({
        'residue-test': MS.core.rel.inRange([
          MS.struct.atomProperty.macromolecular.auth_seq_id(), start, end
        ])
      });
      const data = plugin.managers.structure.hierarchy.current.structures[0]?.cell.obj?.data;
      if (!data) return;
      const selection = Script.getStructureSelection(query, data);
      const loci = StructureSelection.toLociWithSourceUnits(selection);
      plugin.managers.interactivity.lociHighlights.highlightOnly({ loci });
      plugin.managers.camera.focusLoci(loci);
    } catch {
      // Imported structures can use numbering schemes without auth_seq_id.
    }
  }

  async function exportImage() {
    if (!plugin || exporting) return;
    const helper = plugin.helpers.viewportScreenshot;
    if (!helper) return;
    exporting = true;
    try {
      helper.behaviors.values.next({
        ...helper.values,
        resolution: { name: 'custom', params: { width: 2400, height: 1600 } },
        format: { name: 'png', params: {} },
        transparent: false,
        axes: { name: 'off', params: {} }
      });
      await helper.download(`spice-structure-${new Date().toISOString().slice(0, 10)}.png`);
    } catch (e) {
      pushToast('error', m.exportPng(), e instanceof Error ? e.message : String(e));
    } finally {
      exporting = false;
    }
  }

  function reload() {
    generation += 1;
    void loadStructure();
  }

  $effect(() => {
    void currentLocale.value;
    void coordsData;
    void pdbText;
    void rep;
    if (ready) void loadStructure();
  });

  $effect(() => {
    void highlightRange;
    if (ready) void applyHighlight();
  });

  onMount(() => {
    void ensurePlugin().then(() => loadStructure());
    return () => {
      generation += 1;
      try { plugin?.dispose(); } catch { /* cleanup is best effort */ }
      plugin = null;
      structure = null;
    };
  });
</script>

<div class="msv-wrap" data-lang={currentLocale.value}>
  <div class="msv-toolbar">
    <div class="msv-title">{m.viewerTitle()}</div>
    <label class="msv-label">
      <span class="pix-dim">{m.viewerRep()}</span>
      <select bind:value={rep} class="pix-select">
        <option value="auto">{m.viewerAuto()}</option>
        <option value="trace">{m.viewerTrace()}</option>
        <option value="spacefill">{m.viewerSpacefill()}</option>
        <option value="cartoon">{m.viewerCartoon()}</option>
        <option value="ballstick">{m.viewerBallstick()}</option>
      </select>
    </label>
    <div class="msv-actions">
      {#if ready}
        <button class="pix-btn-reset" disabled={exporting} onclick={exportImage} title={m.exportPng()}>
          <Download size={13} /> {exporting ? m.exportPng() : m.exportPng()}
        </button>
        <button class="pix-btn-reset" disabled={loading} onclick={reload} title={m.viewerLoading()}>
          <RefreshCw size={13} />
        </button>
      {/if}
      {#if loading}<span class="pix-led busy"></span>{/if}
    </div>
  </div>

  <div class="msv-container" bind:this={container}></div>

  {#if error}
    <div class="msv-error pix-num bad">{error}</div>
  {:else if !ready}
    <div class="msv-loading pix-dim">{m.viewerLoading()}</div>
  {/if}
</div>

<style>
  .msv-wrap {
    position: relative;
    width: 100%;
    height: 100%;
    min-width: 0;
    min-height: 0;
    display: flex;
    flex-direction: column;
    background: var(--pix-bg);
    border-radius: 4px;
    overflow: hidden;
  }
  .msv-toolbar {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 10px;
    background: var(--pix-bg-2);
    border-bottom: 2px solid var(--pix-border);
    font-size: 11px;
    z-index: 4;
  }
  .msv-title {
    font-weight: bold;
    color: var(--pix-accent-2);
    text-transform: uppercase;
    letter-spacing: 1px;
  }
  .msv-label {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  .msv-actions {
    margin-left: auto;
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  .msv-container {
    flex: 1 1 auto;
    position: relative;
    width: 100%;
    height: 100%;
    min-height: 0;
    min-width: 0;
    z-index: 1;
  }
  .msv-error {
    position: absolute;
    top: 36px;
    left: 10px;
    right: 10px;
    padding: 6px 10px;
    background: rgba(255, 93, 93, 0.15);
    border: 1.5px solid var(--pix-red);
    font-size: 11px;
    z-index: 9;
  }
  .msv-loading {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 11px;
    color: var(--pix-fg-dim);
    z-index: 2;
  }
  :global(.msp-plugin) {
    width: 100% !important;
    height: 100% !important;
  }
</style>
