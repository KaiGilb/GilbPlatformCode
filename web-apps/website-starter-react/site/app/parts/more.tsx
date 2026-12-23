// The rest of the ready blocks, in the language of the page. Each works in a content file.
import type { ComponentProps } from 'react'
import { AppStoreButton } from '@kaigilb/gilbwebsitecode-react-app-store-button'
import { ComparisonList } from '@kaigilb/gilbwebsitecode-react-comparison-list'
import { DeviceFrame, type DeviceFrameProps } from '@kaigilb/gilbwebsitecode-react-device-frame'
import { DoubleBezel } from '@kaigilb/gilbwebsitecode-react-double-bezel'
import { GrainOverlay } from '@kaigilb/gilbwebsitecode-react-grain-overlay'
import { ParallaxLayer } from '@kaigilb/gilbwebsitecode-react-parallax-layer'
import { PlanPicker, type PlanPickerProps } from '@kaigilb/gilbwebsitecode-react-plan-picker'
import { ScoreScaleCard, type ScoreScaleCardProps } from '@kaigilb/gilbwebsitecode-react-score-scale-card'
import { ScrubText } from '@kaigilb/gilbwebsitecode-react-scrub-text'
import { ShimmerHeadline } from '@kaigilb/gilbwebsitecode-react-shimmer-headline'
import { StickyCardDeck, type StickyCardDeckProps } from '@kaigilb/gilbwebsitecode-react-sticky-card-deck'
import { TitledSection } from '@kaigilb/gilbwebsitecode-react-titled-section'
import { WaitlistForm, type WaitlistField, type WaitlistFormProps } from '@kaigilb/gilbwebsitecode-react-waitlist-form'
import { fill } from '../../scripts/lib/model.mjs'
import { useWords } from '../words'
import { PartLink } from './blocks'
import { Picture } from './Picture'
import { NoZoom } from './zoom'

/** `image` is a file in pictures/. */
function PageDeviceFrame({ image, alt = '', ...props }: DeviceFrameProps) {
  const own = image && !/^(\/|https?:)/.test(image)
  return (
    <NoZoom>
      <DeviceFrame {...props} alt={alt} image={own ? undefined : image} picture={own ? <Picture src={image} alt={alt} sizes="(min-width: 768px) 40rem, 100vw" /> : props.picture} />
    </NoZoom>
  )
}

/** The button stands in the reading column, like a line of text. */
function PageAppStoreButton(props: ComponentProps<typeof AppStoreButton>) {
  return <div className="prose-p"><AppStoreButton {...props} /></div>
}

function PagePlanPicker({ label, ...props }: Partial<PlanPickerProps> & Pick<PlanPickerProps, 'plans'>) {
  const { blocks } = useWords()
  return <PlanPicker label={label ?? blocks.choosePlan} {...props} />
}

function PageScoreScaleCard(props: ScoreScaleCardProps) {
  const { blocks } = useWords()
  return <ScoreScaleCard rangeText={(min: string, max: string) => fill(blocks.range, { min, max })} {...props} />
}

function PageStickyCardDeck(props: StickyCardDeckProps) {
  const { blocks } = useWords()
  return <StickyCardDeck railLabel={blocks.steps} {...props} />
}

/** Posts to /api/waitlist: your own server or form service answers that. */
function PageWaitlistForm({ fields, labels, ...props }: WaitlistFormProps) {
  const { waitlist } = useWords()
  return (
    <WaitlistForm
      linkComponent={PartLink}
      turnstileSiteKey={__TURNSTILE_SITE_KEY__ || undefined}
      {...props}
      fields={fields ?? (waitlist.fields as WaitlistField[])}
      labels={{ ...waitlist.labels, ...labels }}
    />
  )
}

export const moreComponents = {
  AppStoreButton: PageAppStoreButton,
  ComparisonList,
  DeviceFrame: PageDeviceFrame,
  DoubleBezel,
  GrainOverlay,
  ParallaxLayer,
  PlanPicker: PagePlanPicker,
  ScoreScaleCard: PageScoreScaleCard,
  ScrubText,
  ShimmerHeadline,
  StickyCardDeck: PageStickyCardDeck,
  TitledSection,
  WaitlistForm: PageWaitlistForm,
}
