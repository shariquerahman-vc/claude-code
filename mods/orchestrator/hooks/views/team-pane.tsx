/* @jsxRuntime classic */
/* @jsx h */
/* @jsxFrag Fragment */
import type { Elements, RenderElement } from 'claude-code'

import type { PaneView, TeamAgent, TeamRun } from '../../types'
import { durationOf, fit } from '../format'
import { SPARK_WIDTH, WIDE_MIN_COLUMNS } from '../limits'
import { selectedIdOf } from '../pane-keys'
import { formatTokens } from '../plan'
import { ROLES } from '../roles'
import { sparkOf } from '../sparkline'
import {
  type PhaseState,
  currentPhaseOf,
  isBusy,
  orderedAgents,
  phaseStatesOf,
  tokensOf,
} from '../team-state'

/** The elements the pane draws with, from `$.ui.resolve(e)`. */
export type Kit = Pick<
  Elements['terminal'],
  'Box' | 'Text' | 'Markdown' | 'Button' | 'Progress'
>

/** What of a `Pane`'s props the layout reads. */
export type PaneLayout = {
  readonly bodyColumns: number
  readonly placement: 'dock' | 'inline' | 'widget' | 'full'
}

/** What the pane's buttons do; the caller owns the effects. */
export type PaneActions = {
  readonly onBack: () => void
  readonly onViewTranscript: (agentId: string) => void
}

const ROLE_WIDTH = 21
const MODEL_WIDTH = 8
const TIME_WIDTH = 7
const TOKENS_WIDTH = 5

const AGENT_GLYPHS: Readonly<Record<string, string>> = {
  completed: '✓',
  failed: '✗',
  killed: '✗',
}

const PHASE_GLYPHS: Readonly<Record<PhaseState, string>> = {
  done: '✓',
  active: '●',
  failed: '✗',
  pending: '○',
}

function glyphOf(status: string): string {
  return AGENT_GLYPHS[status] ?? (isBusy(status) ? '●' : '○')
}

function colorOf(status: string): 'green' | 'red' | 'yellow' | undefined {
  if (status === 'completed') {
    return 'green'
  }

  if (status === 'failed' || status === 'killed') {
    return 'red'
  }

  return isBusy(status) ? 'yellow' : undefined
}

function titleOf(role: string): string {
  return ROLES.find(one => one.key === role)?.title ?? role
}

function elapsedOf(agent: TeamAgent, now: number): string {
  return durationOf((agent.endedAt ?? now) - agent.startedAt)
}

/** One agent's line on the board, wider terminals adding the model and sparkline. */
export function rowTextOf(agent: TeamAgent, now: number, columns: number): string {
  const glyph = glyphOf(agent.status)
  const role = fit(titleOf(agent.role), ROLE_WIDTH)
  const elapsed = fit(elapsedOf(agent, now), TIME_WIDTH)
  const tokens = fit(formatTokens(agent.tokens), TOKENS_WIDTH)

  if (columns < WIDE_MIN_COLUMNS) {
    return [glyph, role, elapsed, tokens].join(' ').trimEnd()
  }

  const cells = [
    glyph,
    role,
    fit(agent.model, MODEL_WIDTH),
    elapsed,
    tokens,
    fit(sparkOf(agent.samples, SPARK_WIDTH), SPARK_WIDTH),
  ]
  const prefix = cells.join(' ')
  // The label is one line: its breaks folded, and cut to what is left of the
  // width (one cell goes to the selection marker, one to the space before it).
  const room = columns - prefix.length - 2
  const label = fit(agent.label.replace(/\s+/g, ' ').trim(), room).trimEnd()

  return `${prefix} ${label}`.trimEnd()
}

function headerTextOf(run: TeamRun): string {
  if (run.endedAt !== undefined) {
    return 'done'
  }

  const index = currentPhaseOf(run)

  return `Phase ${index + 1}/${run.phases.length} · ${run.phases[index]?.title ?? ''}`
}

function boardOf(
  kit: Kit,
  run: TeamRun,
  view: PaneView,
  layout: PaneLayout,
  now: number,
): RenderElement {
  const { Box, Text, Progress } = kit
  const states = phaseStatesOf(run)
  const selectedId = selectedIdOf(run, view)
  const total = tokensOf(run)
  const { estimate } = run
  const isCompact = layout.placement === 'inline' || layout.placement === 'widget'
  const rowColumns = isCompact
    ? Math.min(layout.bodyColumns, WIDE_MIN_COLUMNS - 1)
    : layout.bodyColumns

  return (
    <Box flexDirection="column">
      <Box justifyContent="space-between">
        <Text bold>Orchestrator team</Text>
        <Text dimColor>{headerTextOf(run)}</Text>
      </Box>
      {!isCompact && (
        <Box flexWrap="wrap" columnGap={2}>
          {run.phases.map((phase, index) => (
            <Text dimColor={states[index] === 'pending'}>
              {`${PHASE_GLYPHS[states[index] ?? 'pending']} ${phase.title}`}
            </Text>
          ))}
        </Box>
      )}
      <Progress
        label={`${formatTokens(total)} / ~${formatTokens(estimate.total)} tok`}
        value={estimate.total === 0 ? 0 : Math.min(1, total / estimate.total)}
        valueText={`${formatTokens(estimate.low)}–${formatTokens(estimate.high)}`}
      />
      {run.agents.length === 0 && <Text dimColor>Waiting for the first agent.</Text>}
      {orderedAgents(run).map(agent => (
        <Text
          color={colorOf(agent.status)}
          bold={agent.id === selectedId}
          dimColor={agent.status === 'completed' && agent.id !== selectedId}
        >
          {`${agent.id === selectedId ? '›' : ' '}${rowTextOf(agent, now, rowColumns)}`}
        </Text>
      ))}
      <Text dimColor>j/k select · enter details</Text>
    </Box>
  )
}

function detailOf(
  kit: Kit,
  run: TeamRun,
  view: PaneView,
  now: number,
  actions: PaneActions,
): RenderElement {
  const { Box, Text, Markdown, Button } = kit
  const agent = run.agents.find(one => one.id === selectedIdOf(run, view))

  if (agent === undefined) {
    return <Text dimColor>No agent selected.</Text>
  }

  return (
    <Box flexDirection="column">
      <Text bold>{titleOf(agent.role)}</Text>
      <Text color={colorOf(agent.status)}>
        {`${glyphOf(agent.status)} ${agent.status} · ${agent.model} · ${elapsedOf(agent, now)} · ${formatTokens(agent.tokens)} tok`}
      </Text>
      <Box flexDirection="column" overflowY="scroll" flexGrow={1}>
        <Text bold>Brief</Text>
        <Markdown text={agent.brief === '' ? '_No brief recorded._' : agent.brief} />
        <Text bold>Report</Text>
        <Markdown
          text={agent.report ?? (isBusy(agent.status) ? '_Still working…_' : '_No report._')}
        />
      </Box>
      <Box columnGap={2}>
        <Button
          label="View transcript"
          hotkey="v"
          onPress={() => actions.onViewTranscript(agent.id)}
        />
        <Button label="Back" hotkey="b" onPress={actions.onBack} />
      </Box>
    </Box>
  )
}

/**
 * The team view's body: the board, one agent's details, or a note before the
 * first run. Pure: the caller reads the state and the clock, and owns what
 * the buttons do.
 */
export function teamPane(
  kit: Kit,
  run: TeamRun | null,
  view: PaneView,
  layout: PaneLayout,
  now: number,
  actions: PaneActions,
): RenderElement {
  const { Text } = kit

  if (run === null) {
    return (
      <Text dimColor>
        No team run yet. Start a prompt with team: or run /orchestrate {'<task>'}.
      </Text>
    )
  }

  return view.mode === 'detail'
    ? detailOf(kit, run, view, now, actions)
    : boardOf(kit, run, view, layout, now)
}
