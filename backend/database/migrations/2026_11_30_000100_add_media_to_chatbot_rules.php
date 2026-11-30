<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Let a keyword rule reply with an image / video / document (sent by public
 * link). response_type widens to include image|video|document; media_url holds
 * the public URL, and response_text is reused as the caption.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('chatbot_rules', function (Blueprint $table) {
            $table->string('media_url', 2048)->nullable()->after('template_name');
        });
    }

    public function down(): void
    {
        Schema::table('chatbot_rules', function (Blueprint $table) {
            $table->dropColumn('media_url');
        });
    }
};
