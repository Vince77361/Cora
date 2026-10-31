'use client';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { EDITOR_SIDE_TABS, editorSideTab } from '@/features/card-editor/utils/editor-sidebar';
import { useStudio } from '@/features/card-editor/components/studio/studio-context';
import { TextTab } from './text-tab';
import { DesignTab } from './design-tab';
import { VideoTab } from './video-tab';
import { PublishTab } from './publish-tab';
import { ReviewTab } from './review-tab';

export function SidePanel() {
  const { sideTab, setSideTab } = useStudio();
  return (
    <Tabs value={sideTab} onValueChange={v => setSideTab(editorSideTab(v))} className="studio-side">
      <TabsList aria-label="편집 도구" className="studio-sideTabs">
        {EDITOR_SIDE_TABS.map(t => (
          <TabsTrigger key={t.id} value={t.id}>
            {t.label}
          </TabsTrigger>
        ))}
      </TabsList>
      <TabsContent value="text" forceMount className="studio-sidePane">
        <TextTab />
      </TabsContent>
      <TabsContent value="design" forceMount className="studio-sidePane">
        <DesignTab />
      </TabsContent>
      <TabsContent value="video" forceMount className="studio-sidePane">
        <VideoTab />
      </TabsContent>
      <TabsContent value="publish" forceMount className="studio-sidePane">
        <PublishTab />
      </TabsContent>
      <TabsContent value="review" forceMount className="studio-sidePane">
        <ReviewTab />
      </TabsContent>
    </Tabs>
  );
}
