<?php

namespace App\Modules\Auth\Requests;

use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rules\Password;

class RegisterRequest extends FormRequest
{
    public function authorize(): bool
    {
        return true; // public endpoint
    }

    public function rules(): array
    {
        return [
            'company_name' => ['required', 'string', 'max:255'],
            'name'         => ['required', 'string', 'max:255'],
            // Global uniqueness at signup keeps one email → one owner account simple.
            'email'        => ['required', 'email', 'max:255', 'unique:users,email'],
            'password'     => ['required', 'confirmed', Password::min(8)->mixedCase()->numbers()],
            'phone'        => ['nullable', 'string', 'max:32'],
            // Marketing page this signup entered from (HOME / GBP / WHATSAPP);
            // logs a platform lead for BDM follow-up.
            'source'       => ['sometimes', 'nullable', 'string', 'max:16'],
        ];
    }
}
