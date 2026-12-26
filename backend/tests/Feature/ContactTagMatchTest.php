<?php

namespace Tests\Feature;

use App\Models\Contact;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

/** Covers Contact::scopeWithAnyTag — the tag_list matching used by campaigns and the contacts filter. */
class ContactTagMatchTest extends TestCase
{
    use RefreshDatabase;

    /** @return \Illuminate\Support\Collection<int,int> */
    private function matchIds(string $tag)
    {
        return Contact::withoutGlobalScopes()->withAnyTag([$tag])->pluck('id');
    }

    public function test_matches_case_insensitively_and_across_separators_but_not_partial(): void
    {
        $lower = Contact::factory()->create(['tag_list' => 'vip']);
        $semicolon = Contact::factory()->create(['tag_list' => 'VIP;Pune']);
        $pipe = Contact::factory()->create(['tag_list' => 'Delhi|VIP']);
        $comma = Contact::factory()->create(['tag_list' => 'VIP, Lead']);
        $partial = Contact::factory()->create(['tag_list' => 'VIP Gold']);
        $other = Contact::factory()->create(['tag_list' => 'Lead']);

        $ids = $this->matchIds('VIP');

        $this->assertTrue($ids->contains($lower->id), 'case-insensitive (vip)');
        $this->assertTrue($ids->contains($semicolon->id), 'semicolon separator');
        $this->assertTrue($ids->contains($pipe->id), 'pipe separator');
        $this->assertTrue($ids->contains($comma->id), 'comma separator');
        $this->assertFalse($ids->contains($partial->id), 'no partial match ("VIP Gold")');
        $this->assertFalse($ids->contains($other->id));
    }

    public function test_like_wildcards_in_a_tag_match_nobody(): void
    {
        Contact::factory()->count(3)->create(['tag_list' => 'VIP']);

        // "%" and "_" must be treated as literal tag names, not SQL wildcards —
        // otherwise a campaign targeting "%" would reach every contact.
        $this->assertCount(0, Contact::withoutGlobalScopes()->withAnyTag(['%'])->get());
        $this->assertCount(0, Contact::withoutGlobalScopes()->withAnyTag(['_'])->get());
    }

    public function test_empty_tag_list_leaves_query_unfiltered(): void
    {
        Contact::factory()->count(2)->create(['tag_list' => 'VIP']);

        /** @var Collection $all */
        $all = Contact::withoutGlobalScopes()->withAnyTag([])->get();
        $this->assertCount(2, $all);
    }
}
